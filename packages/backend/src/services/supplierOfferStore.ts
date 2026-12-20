/**
 * Server-side record of supplier offers (#1050).
 *
 * Search persists every supplier offer it returns and hands the client an
 * opaque `offerRef`. Booking and repricing load the offer through that
 * reference, so the supplier's identifier, itinerary and price never come from
 * the request.
 *
 * Failure cases
 * -------------
 * - Saving fails: search still succeeds, without `offerRef`. Those results can
 *   be viewed but not booked by reference.
 * - Unknown reference: `NotFoundError` (404).
 * - Expired reference: `OfferExpiredError` (409), telling the client to search
 *   again.
 * - Reference for a different flight, or a different price: `ConflictError`.
 */

import { Repository } from 'typeorm';
import { z } from 'zod';
import { AppDataSource } from '../db/dataSource';
import type { Flight as FlightEntity } from '../db/entities/Flight';
import { SupplierOffer } from '../db/entities/SupplierOffer';
import type { Flight, ProviderNeutralFlightOffer } from '../types/flight';
import { ConflictError, NotFoundError } from '../utils/errors';
import { logger } from '../utils/logger';
import { assertCheckoutActionable } from './checkoutOfferExpiry';

/** Well beyond the default five-minute search cache, so cached refs stay usable. */
export const SUPPLIER_OFFER_TTL_MS = 30 * 60 * 1000;

export interface OfferToSave {
  flight: Flight;
  /** Unmodified supplier payload. */
  offer: { id?: string; price: { currency: string } };
}

const providerNameSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/i);
const supplierOfferSchema = z.object({
  id: z.string().trim().min(1).max(256),
  price: z.object({ currency: z.string().regex(/^[A-Za-z]{3}$/) }),
});
const normalizedFlightSchema = z.object({
  id: z.string().trim().min(1).max(256),
  from: z.string().regex(/^[A-Z]{3}$/),
  to: z.string().regex(/^[A-Z]{3}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }),
  departure_time: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  airline: z.string().trim().min(1).max(8),
  stops: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  price: z.number().finite().nonnegative(),
  rating: z.number().finite(),
  available_seats: z.number().int().nonnegative(),
  class: z.enum(['economy', 'premium_economy', 'business', 'first']),
});

const isBookableOffer = (provider: string, entry: OfferToSave): boolean =>
  providerNameSchema.safeParse(provider).success &&
  supplierOfferSchema.safeParse(entry.offer).success &&
  normalizedFlightSchema.safeParse(entry.flight).success;

/** "AA100", "AA 0100" and "100" all denote flight 100 of carrier AA. */
function bareFlightNumber(flightNumber: string, airlineCode: string): string {
  const compact = flightNumber.replace(/\s+/g, '').toUpperCase();
  const prefix = airlineCode.toUpperCase();
  return (compact.startsWith(prefix) ? compact.slice(prefix.length) : compact).replace(/^0+/, '');
}

export class SupplierOfferStore {
  constructor(
    private readonly repository: () => Repository<SupplierOffer> = () =>
      AppDataSource.getRepository(SupplierOffer),
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Persist offers and return their flights, in order, with `offerRef` set. */
  async saveAll(provider: string, offers: OfferToSave[]): Promise<Flight[]> {
    // Invalid or unidentifiable offers remain visible but cannot be booked.
    const bookable = offers.filter((entry) => isBookableOffer(provider, entry));
    if (bookable.length === 0) return offers.map(({ flight }) => flight);

    const expiresAt = new Date(this.now().getTime() + SUPPLIER_OFFER_TTL_MS);
    try {
      const repository = this.repository();
      const saved = await repository.save(
        bookable.map(({ flight, offer }) => {
          const parsedOffer = supplierOfferSchema.parse(offer);
          return repository.create({
            provider: provider.trim().toLowerCase(),
            providerOfferId: parsedOffer.id.trim(),
            origin: flight.from,
            destination: flight.to,
            departureTime: new Date(flight.departure_time),
            airlineCode: flight.airline,
            flightNumber: flight.segments?.[0]?.flightNumber ?? '',
            priceCents: Math.round(flight.price * 100),
            currency: parsedOffer.price.currency.toUpperCase(),
            rawOffer: offer as unknown as Record<string, unknown>,
            expiresAt,
          });
        }),
      );
      const refs = new Map(bookable.map((entry, index) => [entry, saved[index].id]));
      return offers.map((entry) => {
        const offerRef = refs.get(entry);
        const parsedOffer = supplierOfferSchema.safeParse(entry.offer);
        if (!offerRef || !parsedOffer.success) return entry.flight;

        const normalized: ProviderNeutralFlightOffer = {
          ...entry.flight,
          providerOfferId: parsedOffer.data.id.trim(),
          offerRef,
          offerExpiresAt: expiresAt.toISOString(),
        };
        return normalized;
      });
    } catch (error) {
      logger.error('Supplier offers could not be persisted; results are not bookable', {
        provider,
        offerCount: bookable.length,
        error: error instanceof Error ? error.message : String(error),
      });
      return offers.map(({ flight }) => flight);
    }
  }

  /** Load a live offer, including the raw payload needed to reprice it. */
  async requireActive(offerRef: string): Promise<SupplierOffer> {
    const offer = await this.repository().findOne({ where: { id: offerRef } });
    if (!offer) throw new NotFoundError('Flight offer not found');

    assertCheckoutActionable({
      sessionExpiresAt: offer.expiresAt,
      offerExpiresAt: offer.expiresAt,
      now: this.now(),
      refreshPath: '/api/v1/flights/search',
    });
    return offer;
  }

  /**
   * Load a live offer and prove it describes the flight being booked.
   *
   * `enforcePriceMatch` (default true) rejects when the offer price no longer
   * equals the flight price. Booking flows that run their own reprice
   * confirmation (#917) pass `false` and evaluate the delta themselves.
   */
  async requireForFlight(
    offerRef: string,
    flight: FlightEntity,
    options: { enforcePriceMatch?: boolean } = {},
  ): Promise<SupplierOffer> {
    const enforcePriceMatch = options.enforcePriceMatch !== false;
    const offer = await this.requireActive(offerRef);

    const sameFlight =
      offer.origin === flight.fromAirport.toUpperCase() &&
      offer.destination === flight.toAirport.toUpperCase() &&
      offer.airlineCode === flight.airlineCode.toUpperCase() &&
      bareFlightNumber(offer.flightNumber, offer.airlineCode) ===
        bareFlightNumber(flight.flightNumber, flight.airlineCode) &&
      new Date(offer.departureTime).getTime() === new Date(flight.departureTime).getTime();
    if (!sameFlight) {
      throw new ConflictError('Flight offer does not match the selected flight');
    }
    if (enforcePriceMatch && offer.priceCents !== flight.priceCents) {
      throw new ConflictError('Flight price changed since the offer was issued. Search again.');
    }
    return offer;
  }

  /** Delete expired offers that no booking refers to. Returns the count. */
  async purgeExpired(): Promise<number> {
    const result = await this.repository()
      .createQueryBuilder()
      .delete()
      .where('"expiresAt" < :now', { now: this.now() })
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM "bookings" "b" WHERE "b"."supplierOfferId" = "supplier_offers"."id")`,
      )
      .execute();
    return result.affected ?? 0;
  }
}

export const supplierOfferStore = new SupplierOfferStore();

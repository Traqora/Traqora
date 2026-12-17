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
import { AppDataSource } from '../db/dataSource';
import type { Flight as FlightEntity } from '../db/entities/Flight';
import { SupplierOffer } from '../db/entities/SupplierOffer';
import type { Flight } from '../types/flight';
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
    // An offer without a supplier id cannot be repriced, so it gets no reference.
    const bookable = offers.filter(({ offer }) => offer.id);
    if (bookable.length === 0) return offers.map(({ flight }) => flight);

    const expiresAt = new Date(this.now().getTime() + SUPPLIER_OFFER_TTL_MS);
    try {
      const repository = this.repository();
      const saved = await repository.save(
        bookable.map(({ flight, offer }) =>
          repository.create({
            provider,
            providerOfferId: offer.id,
            origin: flight.from,
            destination: flight.to,
            departureTime: new Date(flight.departure_time),
            airlineCode: flight.airline,
            flightNumber: flight.segments?.[0]?.flightNumber ?? '',
            priceCents: Math.round(flight.price * 100),
            currency: offer.price.currency,
            rawOffer: offer as unknown as Record<string, unknown>,
            expiresAt,
          }),
        ),
      );
      const refs = new Map(bookable.map(({ offer }, index) => [offer, saved[index].id]));
      return offers.map(({ flight, offer }) => {
        const offerRef = refs.get(offer);
        return offerRef
          ? { ...flight, offerRef, offerExpiresAt: expiresAt.toISOString() }
          : flight;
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

/**
 * Booked itinerary snapshot.
 *
 * A booking must remain interpretable after the underlying `flights` row or
 * the supplier offer changes or is deleted. At booking time we freeze the
 * itinerary the traveler actually purchased: route, times, carrier, price
 * paid, offer reference, expiry and any reprice confirmation.
 */

import type { Flight as FlightEntity } from '../db/entities/Flight';
import type { SupplierOffer } from '../db/entities/SupplierOffer';

export const ITINERARY_SNAPSHOT_VERSION = 1;

export interface SnapshotSegment {
  origin: string;
  destination: string;
  departureLocal?: string;
  arrivalLocal?: string;
  carrier?: string;
  flightNumber?: string;
  cabinClass?: string;
  fareBrand?: string;
}

export interface SnapshotReprice {
  /** Price the traveler accepted when the offer was issued. */
  acceptedCents: number;
  /** Price confirmed at booking time. */
  confirmedCents: number;
  deltaCents: number;
  /** True when the traveler explicitly accepted the new total. */
  travelerAccepted: boolean;
}

export interface AcceptedPriceQuote {
  /** Exact quoted total in integer minor units (cents). */
  quotedCents: number;
  /** ISO-4217 currency code of the accepted quote. */
  currency: string;
  /** ISO-8601 expiry timestamp of the supplier offer. */
  expiresAt: string | null;
  /** Server-side SupplierOffer UUID. */
  supplierOfferId: string;
  /** Upstream provider offer reference. */
  providerOfferId: string | null;
  /** Timestamp when checkout accepted the quote. */
  acceptedAt: string;
}

export interface ItinerarySnapshotV1 {
  version: typeof ITINERARY_SNAPSHOT_VERSION;
  bookedAt: string;
  flight: {
    id: string;
    flightNumber: string;
    airlineCode: string;
    fromAirport: string;
    toAirport: string;
    departureTime: string;
    arrivalTime: string | null;
    priceCents: number;
    seatsAvailableAtBooking: number;
    status: string;
    dataSource: string;
  };
  offer: {
    supplierOfferId: string;
    providerOfferId: string | null;
    offerExpiresAt: string | null;
    priceCents: number;
    currency: string;
    segments: SnapshotSegment[];
  } | null;
  /** Accepted price quote frozen at checkout start (#1083). */
  acceptedQuote: AcceptedPriceQuote | null;
  reprice: SnapshotReprice | null;
}

interface RawOfferSegment {
  departure?: { iataCode?: string; at?: string; carrierCode?: string };
  arrival?: { iataCode?: string; at?: string };
  number?: string;
  class?: string;
}

/** Tolerantly extract per-segment detail from a stored supplier payload. */
const extractSegments = (offer: SupplierOffer): SnapshotSegment[] => {
  const raw = offer.rawOffer as
    | { itineraries?: Array<{ segments?: RawOfferSegment[] }> }
    | null
    | undefined;
  const segments = raw?.itineraries?.[0]?.segments;
  if (!Array.isArray(segments) || segments.length === 0) return [];

  return segments.map((segment) => ({
    origin: segment.departure?.iataCode ?? '',
    destination: segment.arrival?.iataCode ?? '',
    departureLocal: segment.departure?.at,
    arrivalLocal: segment.arrival?.at,
    carrier: segment.departure?.carrierCode,
    flightNumber: segment.number,
    cabinClass: segment.class,
  }));
};

export interface BuildSnapshotInput {
  flight: FlightEntity;
  offer: SupplierOffer | null;
  reprice?: SnapshotReprice | null;
  now?: Date;
}

export function buildAcceptedPriceQuote(
  offer: SupplierOffer | null,
  now: Date = new Date(),
): AcceptedPriceQuote | null {
  if (!offer) return null;
  return {
    quotedCents: offer.priceCents,
    currency: offer.currency,
    expiresAt: offer.expiresAt ? offer.expiresAt.toISOString() : null,
    supplierOfferId: offer.id,
    providerOfferId: offer.providerOfferId ?? null,
    acceptedAt: now.toISOString(),
  };
}

export function buildItinerarySnapshot(input: BuildSnapshotInput): ItinerarySnapshotV1 {
  const { flight, offer, reprice = null } = input;
  const now = input.now ?? new Date();

  return {
    version: ITINERARY_SNAPSHOT_VERSION,
    bookedAt: now.toISOString(),
    flight: {
      id: flight.id,
      flightNumber: flight.flightNumber,
      airlineCode: flight.airlineCode,
      fromAirport: flight.fromAirport,
      toAirport: flight.toAirport,
      departureTime: flight.departureTime.toISOString(),
      arrivalTime: flight.arrivalTime ? flight.arrivalTime.toISOString() : null,
      priceCents: flight.priceCents,
      seatsAvailableAtBooking: flight.seatsAvailable,
      status: flight.status,
      dataSource: flight.dataSource,
    },
    offer: offer
      ? {
          supplierOfferId: offer.id,
          providerOfferId: offer.providerOfferId,
          offerExpiresAt: offer.expiresAt ? offer.expiresAt.toISOString() : null,
          priceCents: offer.priceCents,
          currency: offer.currency,
          segments: extractSegments(offer),
        }
      : null,
    acceptedQuote: buildAcceptedPriceQuote(offer, now),
    reprice,
  };
}

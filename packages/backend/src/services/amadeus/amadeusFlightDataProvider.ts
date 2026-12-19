/**
 * Amadeus flight data provider (#779) — secondary source for search failover.
 *
 * Adapts the existing AmadeusAnalyticsClient (used by flight sync) to the
 * OffchainFlightDataProvider seam so FailoverFlightDataProvider can fall back
 * to it when the offchain repository provider fails.
 *
 * Contract
 * --------
 *   isConfigured() : true when AMADEUS_CLIENT_ID and AMADEUS_CLIENT_SECRET are
 *     present. The default factory only wires this provider into the failover
 *     chain when configured, so development/test environments without
 *     credentials keep the single-provider behaviour.
 *
 *   search(criteria, pagination) : maps FlightSearchCriteria onto the Amadeus
 *     flight-offers search and converts each offer into the shared Flight
 *     shape (see mapAmadeusOfferToFlight). Throws the client's SupplierError —
 *     failover handling is the FailoverFlightDataProvider's job, not ours.
 *
 * Request mapping
 * ---------------
 *   - from/to must be canonical airports (#1048).
 *   - travelClass, nonstop-only `stops`, priceMax and airlines are sent to the
 *     supplier. priceMin, durationMax, other `stops` values and sorting have no
 *     supplier equivalent and are applied to the response here.
 *   - Prices are requested in USD; an offer in another currency is dropped
 *     because Flight.price feeds pricing.usd.
 *   - The API has no offset, so a page is cut from a result set large enough to
 *     contain it. The supplier caps that set at 250 offers.
 *
 * Response mapping
 * ----------------
 *   - id is synthesised from each segment's carrier, number and departure. Fare
 *     variants of one itinerary share an id; only the first in the requested
 *     sort order is kept.
 *   - departure_time is the UTC instant of the airport-local supplier time.
 *   - price is per traveler, matching the repository provider.
 *   - rating has no Amadeus equivalent and is reported as 0.
 *   - Offers without segments, a usable departure or a positive price are
 *     dropped.
 */

import { config } from '../../config';
import {
  CabinClass,
  Flight,
  FlightPagination,
  FlightPriceBreakdown,
  FlightSearchCriteria,
  FlightSegment,
} from '../../types/flight';
import type {
  AmadeusFlightData,
  AmadeusSegment,
  AmadeusTravelerPricing,
} from '../../types/flightSync';
import { OffchainFlightDataProvider } from '../offchainFlightDataProvider';
import { airportLocalToInstant, findAirport, requireAirport } from '../airports/airportRegistry';
import { resolveSegmentCarriers } from '../carrierIdentity';
import { retainSegmentFareAndCabin } from '../flightOfferSegments';
import { validateOfferSegments } from '../itinerarySegments';
import { SupplierOfferStore, supplierOfferStore } from '../supplierOfferStore';
import { AmadeusAnalyticsClient, AmadeusTravelClass } from './amadeusClient';
import { FlightSearchOptions, OffchainFlightDataProvider } from '../offchainFlightDataProvider';
import { getSharedSupplierRateLimiter } from '../supplier/supplierRateLimiter';
import { isAfterKeysetCursor } from '../flightSortKey';
import { SortOrder } from '../../types/flight';

/** Minimal config surface — keeps the provider testable without env vars. */
export interface AmadeusConfigSource {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  timeout?: number;
  supplierDeadlineMs?: number;
  supplierMaxRetries?: number;
  supplierMaxConcurrent?: number;
  supplierMaxQueue?: number;
  supplierMaxRequestsPerSecond?: number;
}

export const AMADEUS_PROVIDER = 'amadeus';

export type AmadeusHealthStatus = {
  status: 'not_configured' | 'healthy' | 'authentication_failed' | 'unreachable' | 'unavailable';
  configured: boolean;
  reachable: boolean;
  authenticated: boolean;
};

/** Largest `max` the flight-offers API accepts. */
const MAX_OFFERS = 250;

const TRAVEL_CLASS: Record<CabinClass, AmadeusTravelClass> = {
  economy: 'ECONOMY',
  premium_economy: 'PREMIUM_ECONOMY',
  business: 'BUSINESS',
  first: 'FIRST',
};

const AMADEUS_CABINS = new Map<string, CabinClass>(
  (Object.entries(TRAVEL_CLASS) as [CabinClass, AmadeusTravelClass][]).map(([cabin, code]) => [
    code,
    cabin,
  ]),
);

const RBD_TO_CABIN: Record<string, CabinClass> = {
  Y: 'economy',
  M: 'economy',
  B: 'economy',
  H: 'economy',
  W: 'premium_economy',
  C: 'business',
  J: 'business',
  D: 'business',
  F: 'first',
  A: 'first',
};

/** "PT7H30M" / "P1DT2H" → minutes; 0 when unparseable. */
export function parseIsoDurationMinutes(duration: string): number {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?$/.exec(duration || '');
  if (!match) return 0;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  return days * 24 * 60 + hours * 60 + minutes;
}

function firstCabinClass(travelerPricings?: AmadeusTravelerPricing[]): CabinClass {
  const details = travelerPricings?.[0]?.fareDetailsBySegment?.[0];
  return (
    AMADEUS_CABINS.get(details?.cabin?.toUpperCase() ?? '') ||
    RBD_TO_CABIN[details?.class?.toUpperCase() ?? ''] ||
    'economy'
  );
}

function segmentCarriers(segment: AmadeusSegment, offer: AmadeusFlightData) {
  const operating =
    segment.operatingAirline?.carrierCode ||
    (typeof segment.operating === 'object' ? segment.operating?.carrierCode : undefined);
  const carriers = resolveSegmentCarriers({
    marketingCarrier: segment.carrierCode || operating || offer.validatingAirlineCodes?.[0] || 'XX',
    operatingCarrier: operating,
  });
  if ('error' in carriers) throw new Error(carriers.error);
  return carriers;
}

/** Offer totals cover the whole party; Flight.price is per traveler. */
function pricePerTraveler(offer: AmadeusFlightData): number {
  const travelers = offer.travelerPricings?.length || 1;
  return Number((Number.parseFloat(offer.price?.grandTotal) / travelers).toFixed(2));
}

/**
 * Extract per-traveler base fare, taxes, fees, and total when the supplier
 * provides breakdown components (#1079). Returns undefined when base fare is absent.
 */
export function extractPriceBreakdown(offer: AmadeusFlightData): FlightPriceBreakdown | undefined {
  const rawPrice = offer.price as
    | {
        currency?: string;
        base?: string;
        total?: string;
        grandTotal?: string;
        fees?: Array<{ amount?: string }>;
        taxes?: Array<{ amount?: string }>;
      }
    | undefined;
  if (!rawPrice?.base) return undefined;

  const travelers = offer.travelerPricings?.length || 1;
  const baseTotal = Number.parseFloat(rawPrice.base);
  const grandTotal = Number.parseFloat(rawPrice.grandTotal ?? rawPrice.total ?? '');
  if (!Number.isFinite(baseTotal) || baseTotal < 0 || !Number.isFinite(grandTotal) || grandTotal <= 0) {
    return undefined;
  }

  const feesTotal = Array.isArray(rawPrice.fees)
    ? rawPrice.fees.reduce((sum, fee) => {
        const amt = Number.parseFloat(fee?.amount ?? '0');
        return Number.isFinite(amt) && amt >= 0 ? sum + amt : sum;
      }, 0)
    : 0;

  const explicitTaxesTotal = Array.isArray(rawPrice.taxes)
    ? rawPrice.taxes.reduce((sum, tax) => {
        const amt = Number.parseFloat(tax?.amount ?? '0');
        return Number.isFinite(amt) && amt >= 0 ? sum + amt : sum;
      }, 0)
    : null;

  const taxesTotal =
    explicitTaxesTotal !== null
      ? explicitTaxesTotal
      : Math.max(0, grandTotal - baseTotal - feesTotal);

  const round2 = (n: number) => Number(n.toFixed(2));
  return {
    baseFare: round2(baseTotal / travelers),
    taxes: round2(taxesTotal / travelers),
    fees: round2(feesTotal / travelers),
    total: round2(grandTotal / travelers),
    currency: rawPrice.currency || 'USD',
  };
}

export function mapAmadeusOfferToFlight(offer: AmadeusFlightData): Flight | null {
  const itinerary = offer.itineraries?.[0];
  const firstSegment = itinerary?.segments?.[0];
  const lastSegment = itinerary?.segments?.[itinerary.segments.length - 1];
  if (!firstSegment || !lastSegment) {
    return null;
  }

  const departureLocal = firstSegment.departure.at;
  const arrivalLocal = lastSegment.arrival.at;
  const origin = findAirport(firstSegment.departure.iataCode);
  const destination = findAirport(lastSegment.arrival.iataCode);
  const departure = origin && airportLocalToInstant(departureLocal, origin);
  const arrival = destination && airportLocalToInstant(arrivalLocal, destination);
  const price = pricePerTraveler(offer);
  if (!departure || !arrival || !(price > 0)) {
    return null;
  }

  // Skip offers whose segments are structurally broken (bad IATA codes,
  // arrival before departure, non-connecting legs) rather than booking
  // against an itinerary we cannot represent faithfully.
  if (validateOfferSegments(itinerary.segments).length > 0) {
    return null;
  }

  const fares = retainSegmentFareAndCabin(offer);
  const segments: FlightSegment[] = itinerary.segments.map((segment, index) => {
    const { marketingCarrier, operatingCarrier } = segmentCarriers(segment, offer);
    return {
      from: segment.departure.iataCode,
      to: segment.arrival.iataCode,
      departure_local: segment.departure.at,
      arrival_local: segment.arrival.at,
      flightNumber: segment.number || '',
      marketingCarrier,
      operatingCarrier,
      cabinClass: fares[index].cabinClass,
      fareBrand: fares[index].fareBrand,
    };
  });
  const id = [
    AMADEUS_PROVIDER,
    ...segments.map((s) => `${s.marketingCarrier}${s.flightNumber}-${s.departure_local}`),
  ].join('-');

  return {
    id,
    from: firstSegment.departure.iataCode,
    to: lastSegment.arrival.iataCode,
    date: departureLocal.slice(0, 10),
    departure_time: departure.toISOString(),
    arrival_time: arrival.toISOString(),
    airline: segments[0].marketingCarrier,
    stops: segments.length - 1,
    duration:
      parseIsoDurationMinutes(itinerary.duration) ||
      Math.max(
        0,
        Math.round((arrival.getTime() - departure.getTime()) / 60000),
      ),
    price,
    rating: 0,
    available_seats: offer.numberOfBookableSeats ?? 0,
    class: firstCabinClass(offer.travelerPricings),
    providerOfferId: offer.id || id,
    marketingCarrier: segments[0].marketingCarrier,
    operatingCarrier: segments[0].operatingCarrier,
    segments,
    ...(extractPriceBreakdown(offer) && { priceBreakdown: extractPriceBreakdown(offer) }),
  };
}

interface MappedOffer {
  flight: Flight;
  offer: AmadeusFlightData;
}

function matchesCriteria(flight: Flight, criteria: FlightSearchCriteria, airlines: string[]): boolean {
  return (
    flight.available_seats >= (criteria.passengers || 1) &&
    (criteria.priceMin === undefined || flight.price >= criteria.priceMin) &&
    (criteria.priceMax === undefined || flight.price <= criteria.priceMax) &&
    (criteria.durationMax === undefined || flight.duration <= criteria.durationMax) &&
    (!criteria.stops?.length || criteria.stops.includes(flight.stops)) &&
    (airlines.length === 0 || airlines.includes(flight.airline))
  );
}

function sortValue(flight: Flight, sortBy: FlightSearchCriteria['sortBy']): number {
  return sortBy === 'departure_time' ? Date.parse(flight.departure_time) : flight[sortBy];
}

export class AmadeusFlightDataProvider implements OffchainFlightDataProvider {
  private readonly cfg: AmadeusConfigSource;
  private client: AmadeusAnalyticsClient | null = null;

  constructor(
    cfg: AmadeusConfigSource = config as AmadeusConfigSource,
    private readonly offerStore: Pick<SupplierOfferStore, 'saveAll'> = supplierOfferStore,
  ) {
    this.cfg = cfg;
  }

  isConfigured(): boolean {
    return Boolean(this.cfg.clientId && this.cfg.clientSecret);
  }

  async healthCheck(signal?: AbortSignal): Promise<AmadeusHealthStatus> {
    if (!this.isConfigured()) {
      return { status: 'not_configured', configured: false, reachable: false, authenticated: false };
    }

    try {
      await this.getClient().authenticate({ signal });
      return { status: 'healthy', configured: true, reachable: true, authenticated: true };
    } catch (error) {
      const supplierStatus = (error as { context?: { supplierStatus?: number } })?.context?.supplierStatus;
      if (supplierStatus === 401 || supplierStatus === 403) {
        return { status: 'authentication_failed', configured: true, reachable: true, authenticated: false };
      }
      if (supplierStatus !== undefined) {
        return { status: 'unavailable', configured: true, reachable: true, authenticated: false };
      }
      return { status: 'unreachable', configured: true, reachable: false, authenticated: false };
    }
  }

  private getClient(): AmadeusAnalyticsClient {
    if (!this.client) {
      this.client = new AmadeusAnalyticsClient({
        clientId: this.cfg.clientId as string,
        clientSecret: this.cfg.clientSecret as string,
        baseUrl: this.cfg.baseUrl,
        timeout: this.cfg.timeout,
        deadlineMs: this.cfg.supplierDeadlineMs,
        retryOptions: { retries: this.cfg.supplierMaxRetries },
        rateLimiter: getSharedSupplierRateLimiter(`amadeus:${this.cfg.clientId}`, {
          maxConcurrent: this.cfg.supplierMaxConcurrent,
          maxQueue: this.cfg.supplierMaxQueue,
          maxRequestsPerSecond: this.cfg.supplierMaxRequestsPerSecond,
        }),
      });
    }
    return this.client;
  }

  async search(
    criteria: FlightSearchCriteria,
    pagination: FlightPagination,
    options: FlightSearchOptions = {},
  ): Promise<Flight[]> {
    if (!this.isConfigured()) {
      throw new Error('Amadeus provider is not configured (missing AMADEUS_CLIENT_ID/AMADEUS_CLIENT_SECRET)');
    }

    const from = requireAirport(criteria.from).code;
    const to = requireAirport(criteria.to).code;
    const airlines = (criteria.airlines ?? []).map((code) => code.trim().toUpperCase());
    const supplierAirlines = airlines.filter((code) => /^[A-Z0-9]{2}$/.test(code));
    if (airlines.length > 0 && supplierAirlines.length === 0) {
      return [];
    }

    const sortBy = criteria.sortBy ?? 'price';
    const resolvedSortOrder: SortOrder =
      criteria.sortOrder ?? (sortBy === 'rating' ? 'desc' : 'asc');
    const direction = resolvedSortOrder === 'asc' ? 1 : -1;
    const nonStop = criteria.stops?.length === 1 && criteria.stops[0] === 0;
    // Offers arrive cheapest first. Any other order, or a filter the supplier
    // cannot apply, needs the full result set before a page can be cut.
    const needsFullSet =
      sortBy !== 'price' ||
      direction === -1 ||
      criteria.priceMin !== undefined ||
      criteria.durationMax !== undefined ||
      Boolean(criteria.stops?.length && !nonStop);
    const pageEnd = pagination.offset + pagination.limit;

    const offers = await this.getClient().searchFlights({
      originLocationCode: from,
      destinationLocationCode: to,
      departureDate: criteria.date,
      adults: Math.max(1, criteria.passengers || 1),
      // A keyset cursor can sit anywhere in the result set, so it needs the
      // full fetch just like an unsupported sort or filter.
      max: (needsFullSet || pagination.cursor) ? MAX_OFFERS : Math.min(MAX_OFFERS, pageEnd),
      travelClass: criteria.travelClass && TRAVEL_CLASS[criteria.travelClass],
      nonStop: nonStop || undefined,
      // A zero maximum is invalid upstream; the local filter still applies it.
      maxPrice: criteria.priceMax ? Math.ceil(criteria.priceMax) : undefined,
      includedAirlineCodes: supplierAirlines.length ? supplierAirlines.join(',') : undefined,
      currencyCode: 'USD',
      throwOnError: true,
    }, { signal: options.signal });
    const seen = new Set<string>();
    const ordered = offers
      .filter((offer) => offer.price?.currency === 'USD')
      .map((offer) => ({ offer, flight: mapAmadeusOfferToFlight(offer) }))
      .filter((mapped): mapped is MappedOffer => mapped.flight !== null)
      .filter(({ flight }) => matchesCriteria(flight, criteria, supplierAirlines))
      .sort((a, b) => {
        const diff = (sortValue(a.flight, sortBy) - sortValue(b.flight, sortBy)) * direction;
        // Id tiebreak is always ascending, matching the repository providers.
        return diff !== 0 ? diff : a.flight.id < b.flight.id ? -1 : a.flight.id > b.flight.id ? 1 : 0;
      })
      .filter(({ flight }) => !seen.has(flight.id) && Boolean(seen.add(flight.id)));

    // Keyset cursors seek past the cursor row; legacy offset cursors slice.
    const positioned = pagination.cursor
      ? ordered.filter(({ flight }) =>
          isAfterKeysetCursor(flight, pagination.cursor!, sortBy, resolvedSortOrder),
        )
      : ordered.slice(pagination.offset);
    const page = positioned.slice(0, pagination.limit);

    return this.offerStore.saveAll(AMADEUS_PROVIDER, page);
  }
}

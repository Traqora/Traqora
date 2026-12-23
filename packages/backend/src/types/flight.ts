export type CabinClass = 'economy' | 'premium_economy' | 'business' | 'first';

export type FlightSortBy = 'price' | 'duration' | 'departure_time' | 'rating';

export type SortOrder = 'asc' | 'desc';

/** One leg of a supplier itinerary. Times are airport-local, as supplied. */
export interface FlightSegment {
  from: string;
  to: string;
  departure_local: string;
  arrival_local: string;
  flightNumber: string;
  marketingCarrier: string;
  operatingCarrier: string;
  cabinClass: CabinClass;
  fareBrand: string;
}

export interface FlightPriceBreakdown {
  baseFare: number;
  taxes: number;
  fees: number;
  total: number;
  currency: string;
}

export interface Flight {
  id: string;
  from: string;
  to: string;
  date: string;
  departure_time: string;
  /** Arrival instant in UTC when supplied by the provider. */
  arrival_time?: string;
  airline: string;
  stops: number;
  duration: number;
  price: number;
  rating: number;
  available_seats: number;
  class: CabinClass;
  /** Supplier's own offer id; only unique within one supplier response (#914). */
  providerOfferId?: string;
  marketingCarrier?: string;
  operatingCarrier?: string;
  segments?: FlightSegment[];
  /** Opaque handle to the server-side offer record (#1050). */
  offerRef?: string;
  offerExpiresAt?: string;
  /** Per-traveler price components when supplied by the provider (#1079). */
  priceBreakdown?: FlightPriceBreakdown;
}

/**
 * Booking-ready provider result. `offerRef` is the stable opaque server key;
 * `providerOfferId` is provider-scoped and must not be used as a global key.
 */
export interface ProviderNeutralFlightOffer extends Flight {
  providerOfferId: string;
  offerRef: string;
  offerExpiresAt: string;
}

export interface EnrichedFlight extends Flight {
  /** Local display time resolved from the origin airport's validated time zone. */
  departure_local_time: string;
  departure_time_zone: string;
  /** Local display time resolved from the destination airport's validated time zone. */
  arrival_local_time?: string;
  arrival_time_zone?: string;
  /** Currency the displayed `price`/`pricing` values are denominated in. */
  currency?: string;
  pricing: {
    usd: number;
    xlm: number;
    xlm_usd_rate: number;
  };
  on_chain: {
    listed: boolean;
    reservable: boolean;
    contract_flight_id: string;
    available_seats: number;
  };
}

export interface FlightSearchCriteria {
  from: string;
  to: string;
  date: string;
  passengers: number;
  travelClass: CabinClass;
  priceMin?: number;
  priceMax?: number;
  airlines?: string[];
  stops?: number[];
  durationMax?: number;
  /** ISO-8601 timestamp; inclusive lower bound on departure_time. */
  departureAfter?: string;
  /** ISO-8601 timestamp; inclusive upper bound on departure_time. */
  departureBefore?: string;
  sortBy: FlightSortBy;
  sortOrder?: SortOrder;
  cursor?: string;
  pageSize: number;
}

import { CursorPaginationMeta } from './pagination';

export interface FlightSearchResponse {
  data: EnrichedFlight[];
  pagination: CursorPaginationMeta;
  /** Counts only; deliberately excludes supplier names and failure details. */
  provider_results?: {
    complete: boolean;
    succeeded: number;
    failed: number;
  };
}

/**
 * Keyset ("seek") position for stable cursor pagination.
 *
 * `sortValue` is the value of the active sort column on the last row of the
 * previous page; `id` is the ascending tiebreaker. Because the position is a
 * row value rather than an offset, pages stay stable when flights are inserted,
 * removed or repriced between requests.
 */
export interface FlightKeysetCursor {
  sortValue: number | string;
  id: string;
}

export interface FlightPagination {
  limit: number;
  /** Legacy offset, still honoured by providers that only support it. */
  offset: number;
  /** Keyset position; when present it takes precedence over `offset`. */
  cursor?: FlightKeysetCursor;
}

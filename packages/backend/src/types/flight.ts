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

export interface Flight {
  id: string;
  from: string;
  to: string;
  date: string;
  departure_time: string;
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
}

export interface EnrichedFlight extends Flight {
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
  sortBy: FlightSortBy;
  sortOrder?: SortOrder;
  cursor?: string;
  pageSize: number;
}

import { CursorPaginationMeta } from './pagination';

export interface FlightSearchResponse {
  data: EnrichedFlight[];
  pagination: CursorPaginationMeta;
}

export interface FlightPagination {
  limit: number;
  offset: number;
}

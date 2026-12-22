import { FlightRepository } from '../repositories/flightRepository';
import { Flight, FlightPagination, FlightSearchCriteria } from '../types/flight';

export interface ProviderResultsSummary {
  complete: boolean;
  succeeded: number;
  failed: number;
}

/** Lifecycle stage reported while a search is in flight. */
export type FlightSearchStage =
  | 'provider_search'
  | 'registry_lookup'
  | 'enrichment'
  | 'completed';

export interface FlightSearchProgress {
  stage: FlightSearchStage;
  /** Rough completion estimate in the range 0..1. */
  progress: number;
  /** Human-readable detail, e.g. number of offers retrieved. */
  message?: string;
}

export interface FlightSearchOptions {
  /** Aborted when the caller no longer wants the result, e.g. the HTTP client disconnected. */
  signal?: AbortSignal;
  /** Optional progress sink for async search jobs and SSE streams. */
  onProgress?: (update: FlightSearchProgress) => void;
  /** Per-request counts for a response that was assembled after provider failover. */
  onProviderResults?: (summary: ProviderResultsSummary) => void;
}

export interface OffchainFlightDataProvider {
  search(
    criteria: FlightSearchCriteria,
    pagination: FlightPagination,
    options?: FlightSearchOptions,
  ): Promise<Flight[]>;
}

export class RepositoryOffchainFlightDataProvider implements OffchainFlightDataProvider {
  constructor(private readonly repository: FlightRepository) {}

  async search(criteria: FlightSearchCriteria, pagination: FlightPagination): Promise<Flight[]> {
    return this.repository.searchFlights(criteria, pagination);
  }
}

import { SearchCache } from '../cache/searchCache';
import { config } from '../config';
import { getPostgresPool } from '../db/postgres';
import {
  FlightRepository,
  InMemoryFlightRepository,
  PostgresFlightRepository,
} from '../repositories/flightRepository';
import {
  EnrichedFlight,
  FlightKeysetCursor,
  FlightSearchCriteria,
  FlightSearchResponse,
  SortOrder,
} from '../types/flight';
import { flightSortValue } from './flightSortKey';
import {
  FlightSearchOptions,
  FlightSearchStage,
  OffchainFlightDataProvider,
  RepositoryOffchainFlightDataProvider,
} from './offchainFlightDataProvider';
import {
  FailoverFlightDataProvider,
  NamedFlightDataProvider,
} from './failoverFlightDataProvider';
import { SupplierError } from './supplier/supplierErrors';
import { AmadeusFlightDataProvider } from './amadeus/amadeusFlightDataProvider';
import { sloMeasure } from '../monitoring/slo';
import { createFlightRegistryService, FlightRegistryService } from './flightRegistryService';
import {
  flightInventoryInconsistencyKind,
} from './flightInventoryConsistency';
import { measureAsync, recordFlightInventoryInconsistency } from './metrics';
import { buildFlightSearchCacheKey, getFlightSearchCache, getOrSetFlightSearchCache } from './cache';
import { formatAirportLocalTime } from '../utils/airportTimezones';

interface CursorPayload {
  /** Legacy offset pagination (pre-keyset cursors). */
  offset?: number;
  /** Keyset position: value of the sort column + id tiebreaker on the last row. */
  k?: { v: number | string; id: string };
  /** Sort binding — a cursor is only valid for the search shape that produced it. */
  s?: FlightSearchCriteria['sortBy'];
  o?: SortOrder;
  p?: number;
}

interface DecodedCursor {
  offset: number;
  keyset?: FlightKeysetCursor;
}

const defaultSortOrder = (sortBy: FlightSearchCriteria['sortBy']): SortOrder => {
  return sortBy === 'rating' ? 'desc' : 'asc';
};

const encodeCursor = (payload: CursorPayload): string => {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
};

const decodeCursor = (cursor: string | undefined, criteria: FlightSearchCriteria): DecodedCursor => {
  if (!cursor) {
    return { offset: 0 };
  }

  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as CursorPayload;

    // Legacy offset cursors remain valid for backwards compatibility.
    if (parsed.k === undefined) {
      if (typeof parsed.offset !== 'number' || parsed.offset < 0) {
        throw new Error('Invalid cursor offset');
      }
      return { offset: parsed.offset };
    }

    const keyset = parsed.k;
    if (
      typeof keyset.id !== 'string' ||
      (typeof keyset.v !== 'number' && typeof keyset.v !== 'string') ||
      parsed.s !== criteria.sortBy ||
      parsed.o !== criteria.sortOrder ||
      parsed.p !== criteria.pageSize
    ) {
      throw new Error('Invalid cursor value');
    }

    return { offset: 0, keyset: { sortValue: keyset.v, id: keyset.id } };
  } catch (_error) {
    throw new Error('Invalid cursor value');
  }
};

const normalizeSearchCriteria = (criteria: FlightSearchCriteria): FlightSearchCriteria => {
  return {
    ...criteria,
    sortOrder: criteria.sortOrder || defaultSortOrder(criteria.sortBy),
    airlines: criteria.airlines?.map((airline) => airline.trim()).filter(Boolean),
  };
};

const toXlm = (usdPrice: number, xlmUsdRate: number): number => {
  if (xlmUsdRate <= 0) {
    return 0;
  }

  return Number((usdPrice / xlmUsdRate).toFixed(2));
};

export function airportLocalDisplayContext(flight: Flight) {
  const departure = formatAirportLocalTime(flight.departure_time, flight.from);
  const arrival = flight.arrival_time
    ? formatAirportLocalTime(flight.arrival_time, flight.to)
    : undefined;

  return {
    departure_local_time: departure.localTime,
    departure_time_zone: departure.timeZone,
    ...(arrival && {
      arrival_local_time: arrival.localTime,
      arrival_time_zone: arrival.timeZone,
    }),
  };
}

export class FlightSearchService {
  private readonly provider: OffchainFlightDataProvider;
  private readonly registryService: FlightRegistryService;
  private readonly cache: SearchCache;
  private readonly cacheTtlSeconds: number;
  private readonly xlmUsdRate: number;

  constructor(
    repository: FlightRepository,
    cache: SearchCache,
    cacheTtlSeconds = 300,
    provider?: OffchainFlightDataProvider,
    registryService?: FlightRegistryService,
    xlmUsdRate = config.xlmUsdRate
  ) {
    this.provider = provider || new RepositoryOffchainFlightDataProvider(repository);
    this.registryService = registryService || createFlightRegistryService();
    this.cache = cache;
    this.cacheTtlSeconds = cacheTtlSeconds;
    this.xlmUsdRate = xlmUsdRate;
  }

  async searchFlights(
    criteria: FlightSearchCriteria,
    options: FlightSearchOptions = {}
  ): Promise<FlightSearchResponse> {
    // Whole-search latency (including cache hits) is the user-facing SLO
    // metric for the booking funnel (issue #593).
    return sloMeasure('search', async () => {
      const normalizedCriteria = normalizeSearchCriteria(criteria);
      const cacheKey = buildFlightSearchCacheKey(normalizedCriteria);

      // Read-through: a miss (or a cache outage) recomputes and re-caches under
      // the configured TTL, so entries never outlive `flightSearchCacheTtlSeconds`.
      return getOrSetFlightSearchCache(this.cache, cacheKey, this.cacheTtlSeconds, () =>
        this.buildResponse(normalizedCriteria, options)
      );
    });
  }

  private async buildResponse(
    normalizedCriteria: FlightSearchCriteria,
    options: FlightSearchOptions
  ): Promise<FlightSearchResponse> {
    const { offset, keyset } = decodeCursor(normalizedCriteria.cursor, normalizedCriteria);
    let providerResults: FlightSearchResponse['provider_results'];
    const report = (stage: FlightSearchStage, progress: number, message?: string) => {
      options.onProgress?.({ stage, progress, message });
    };

    report('provider_search', 0.1);
    const flights = await measureAsync('flight_search', 'provider_search', () =>
      this.provider.search(normalizedCriteria, {
        limit: normalizedCriteria.pageSize + 1,
        offset,
        cursor: keyset,
      }, {
        ...options,
        onProviderResults: (summary) => {
          providerResults = summary;
          options.onProviderResults?.(summary);
        },
      })
    );
    report('provider_search', 0.6, `${flights.length} offer(s) retrieved`);

    // The repository provider cannot be interrupted, so check before starting the registry lookups.
    if (options.signal?.aborted) {
      throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');
    }

    const hasMore = flights.length > normalizedCriteria.pageSize;
    const pageFlights = hasMore ? flights.slice(0, normalizedCriteria.pageSize) : flights;

    report('registry_lookup', 0.7);
    const onChainStates = await measureAsync('flight_search', 'registry_state_lookup', () =>
      this.registryService.getStates(pageFlights)
    );
    if (options.signal?.aborted) {
      throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');
    }
    report('enrichment', 0.85);
    const enrichedFlights: EnrichedFlight[] = pageFlights.reduce<EnrichedFlight[]>((acc, flight) => {
      const state = onChainStates[flight.id];
      // Request-time inventory consistency check: flag drift between the
      // repository view and the on-chain registry (the scheduled job covers
      // flights that never appear in a search).
      const inconsistency = flightInventoryInconsistencyKind(flight, state);
      if (inconsistency) {
        recordFlightInventoryInconsistency(inconsistency);
      }
      if (!state?.listed || !state.reservable || state.available_seats < normalizedCriteria.passengers) {
        return acc;
      }

      acc.push({
        ...flight,
        ...airportLocalDisplayContext(flight),
        pricing: {
          usd: flight.price,
          xlm: toXlm(flight.price, this.xlmUsdRate),
          xlm_usd_rate: this.xlmUsdRate,
        },
        on_chain: {
          listed: state.listed,
          reservable: state.reservable,
          contract_flight_id: state.contract_flight_id,
          available_seats: state.available_seats,
        },
      });

      return acc;
    }, []);

    // The cursor is a keyset position on the last raw provider row, so it stays
    // valid even when on-chain enrichment filters flights out of the page.
    const lastPageFlight = pageFlights[pageFlights.length - 1];
    report('completed', 1);

    const response: FlightSearchResponse = {
      data: enrichedFlights,
      pagination: {
        next_cursor: hasMore && lastPageFlight
          ? encodeCursor({
              k: {
                v: flightSortValue(lastPageFlight, normalizedCriteria.sortBy),
                id: lastPageFlight.id,
              },
              s: normalizedCriteria.sortBy,
              o: normalizedCriteria.sortOrder,
              p: normalizedCriteria.pageSize,
            })
          : null,
        has_more: hasMore,
        page_size: normalizedCriteria.pageSize,
      },
      ...(providerResults && { provider_results: providerResults }),
    };

    return response;
  }
}

export const createDefaultFlightSearchService = (): FlightSearchService => {
  const repository: FlightRepository = config.databaseUrl
    ? new PostgresFlightRepository(getPostgresPool())
    : new InMemoryFlightRepository();

  // #779: provider failover — the offchain repository stays primary; the
  // Amadeus flight-offers API joins the chain as secondary only when AMADEUS
  // credentials are configured, so dev/test keep single-provider behaviour.
  const failoverProviders: NamedFlightDataProvider[] = [
    {
      name: 'offchain-repository',
      provider: new RepositoryOffchainFlightDataProvider(repository),
    },
  ];
  const amadeusProvider = new AmadeusFlightDataProvider();
  if (amadeusProvider.isConfigured()) {
    failoverProviders.push({ name: 'amadeus', provider: amadeusProvider });
  }
  const provider: OffchainFlightDataProvider = new FailoverFlightDataProvider(failoverProviders);

  return new FlightSearchService(
    repository,
    getFlightSearchCache(),
    config.flightSearchCacheTtlSeconds,
    provider,
  );
};

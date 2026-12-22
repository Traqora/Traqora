import cron from 'node-cron';
import { config } from '../config';
import { getPostgresPool } from '../db/postgres';
import {
  normalizeDateValue,
  normalizeTimestamp,
} from '../repositories/flightRepository';
import { CabinClass, Flight } from '../types/flight';
import {
  createFlightRegistryService,
  FlightRegistryService,
  FlightRegistryState,
} from '../services/flightRegistryService';
import {
  InventoryConsistencySummary,
  summarizeInventoryConsistency,
} from '../services/flightInventoryConsistency';
import { createJobLogger } from './jobLogger';
import { logger } from '../utils/logger';

/**
 * Scheduled flight-inventory consistency check.
 *
 * Compares the off-chain `flights` table against the on-chain flight
 * registry and records `traqora_flight_inventory_inconsistencies_total` for
 * every mismatch (missing state, unlisted, unreservable, seat-count drift).
 * The same detection runs at request time during search enrichment, so this
 * job is the backstop that catches drift on flights nobody searched for.
 */

const CRON_EXPRESSION =
  process.env.FLIGHT_INVENTORY_CONSISTENCY_CRON || '41 3 * * *';

const BATCH_SIZE = Number(process.env.FLIGHT_INVENTORY_CHECK_BATCH || 200);

interface FlightInventoryRow {
  id: string;
  origin: string;
  destination: string;
  departure_date: string | Date;
  departure_time: string | Date;
  airline_code: string;
  stops: number;
  duration_minutes: number;
  price: number;
  rating: number;
  available_seats: number;
  cabin_class: CabinClass;
}

const rowToFlight = (row: FlightInventoryRow): Flight => ({
  id: row.id,
  from: row.origin,
  to: row.destination,
  date: normalizeDateValue(row.departure_date),
  departure_time: normalizeTimestamp(row.departure_time),
  airline: row.airline_code,
  stops: row.stops,
  duration: row.duration_minutes,
  price: Number(row.price),
  rating: Number(row.rating),
  available_seats: row.available_seats,
  class: row.cabin_class,
});

const listRepositoryFlights = async (): Promise<Flight[]> => {
  if (!config.databaseUrl) return [];
  const result = await getPostgresPool().query<FlightInventoryRow>(
    `SELECT id, origin, destination, departure_date, departure_time,
            airline_code, stops, duration_minutes, price, rating,
            available_seats, cabin_class
       FROM flights
      ORDER BY updated_at DESC
      LIMIT $1`,
    [BATCH_SIZE],
  );
  return result.rows.map(rowToFlight);
};

export interface FlightInventoryConsistencyDeps {
  listFlights?: () => Promise<Flight[]>;
  getStates?: (
    flights: Flight[],
  ) => Promise<Record<string, FlightRegistryState>>;
}

export async function runFlightInventoryConsistencyCheck(
  deps: FlightInventoryConsistencyDeps = {},
): Promise<InventoryConsistencySummary> {
  const log = createJobLogger('flight-inventory-consistency');
  const listFlights = deps.listFlights ?? listRepositoryFlights;
  const registryService: FlightRegistryService =
    createFlightRegistryService();
  const getStates =
    deps.getStates ?? ((flights: Flight[]) => registryService.getStates(flights));

  log.start();
  try {
    const flights = await listFlights();
    if (flights.length === 0) {
      const summary: InventoryConsistencySummary = {
        checked: 0,
        inconsistent: 0,
        byKind: {
          missing_state: 0,
          not_listed: 0,
          not_reservable: 0,
          seat_count_drift: 0,
        },
      };
      log.complete({ ...summary } as Record<string, unknown>);
      return summary;
    }

    const states = await getStates(flights);
    const summary = summarizeInventoryConsistency(flights, states);

    if (summary.inconsistent > 0) {
      logger.warn('Flight inventory inconsistencies detected', {
        job: 'flight-inventory-consistency',
        ...summary,
      });
    }
    log.complete({ ...summary } as Record<string, unknown>);
    return summary;
  } catch (error) {
    log.fail({
      step: 'inventory_consistency_check',
      error: error instanceof Error ? error.message : String(error),
    });
    return { checked: 0, inconsistent: 0, byKind: {
      missing_state: 0, not_listed: 0, not_reservable: 0, seat_count_drift: 0,
    } };
  }
}

export const initFlightInventoryConsistencyCron = (): void => {
  cron.schedule(CRON_EXPRESSION, () => {
    // Without Postgres there is no repository inventory to reconcile.
    if (config.databaseUrl) void runFlightInventoryConsistencyCheck();
  });
};

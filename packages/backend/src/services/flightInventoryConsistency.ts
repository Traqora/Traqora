import { Flight } from '../types/flight';
import { FlightRegistryState } from './flightRegistryService';
import { recordFlightInventoryInconsistency } from './metrics';

/**
 * Flight inventory consistency checks.
 *
 * The off-chain repository (Postgres `flights` table or supplier offers) and
 * the on-chain flight registry can drift: a flight may be listed in the
 * repository but missing, unlisted or unreservable on-chain, or the seat
 * counts may disagree. Both the request-time enrichment path and the
 * scheduled consistency job use this module so they flag the same kinds of
 * mismatch.
 */

export type FlightInventoryInconsistencyKind =
  | 'missing_state'
  | 'not_listed'
  | 'not_reservable'
  | 'seat_count_drift';

/** Absolute seat-count difference tolerated before flagging drift. */
export const SEAT_COUNT_DRIFT_TOLERANCE = 4;

/**
 * Returns the first inconsistency found for a flight, or null when the
 * repository view and the on-chain state agree. `missing_state` covers
 * flights the registry has no record of at all.
 */
export const flightInventoryInconsistencyKind = (
  flight: Pick<Flight, 'id' | 'available_seats'>,
  state: FlightRegistryState | undefined,
): FlightInventoryInconsistencyKind | null => {
  if (!state) return 'missing_state';
  if (!state.listed) return 'not_listed';
  if (!state.reservable) return 'not_reservable';
  if (
    Math.abs(state.available_seats - flight.available_seats) >
    SEAT_COUNT_DRIFT_TOLERANCE
  ) {
    return 'seat_count_drift';
  }
  return null;
};

export interface InventoryConsistencySummary {
  checked: number;
  inconsistent: number;
  byKind: Record<FlightInventoryInconsistencyKind, number>;
}

/**
 * Compares a batch of repository flights against their on-chain states,
 * records a metric per inconsistency and returns a summary. Pass
 * `recordMetrics: false` when the caller records metrics itself.
 */
export const summarizeInventoryConsistency = (
  flights: Flight[],
  states: Record<string, FlightRegistryState>,
  options: { recordMetrics?: boolean } = {},
): InventoryConsistencySummary => {
  const recordMetrics = options.recordMetrics !== false;
  const byKind: Record<FlightInventoryInconsistencyKind, number> = {
    missing_state: 0,
    not_listed: 0,
    not_reservable: 0,
    seat_count_drift: 0,
  };
  let inconsistent = 0;

  for (const flight of flights) {
    const kind = flightInventoryInconsistencyKind(flight, states[flight.id]);
    if (!kind) continue;
    inconsistent += 1;
    byKind[kind] += 1;
    if (recordMetrics) {
      recordFlightInventoryInconsistency(kind);
    }
  }

  return { checked: flights.length, inconsistent, byKind };
};

import {
  flightInventoryInconsistencyKind,
  summarizeInventoryConsistency,
  SEAT_COUNT_DRIFT_TOLERANCE,
} from '../src/services/flightInventoryConsistency';
import { runFlightInventoryConsistencyCheck } from '../src/jobs/flightInventoryConsistencyJob';
import { Flight } from '../src/types/flight';
import { FlightRegistryState } from '../src/services/flightRegistryService';

const flight = (overrides: Partial<Flight> = {}): Flight => ({
  id: 'FL-1',
  from: 'JFK',
  to: 'LAX',
  date: '2026-05-01',
  departure_time: '2026-05-01T09:00:00.000Z',
  airline: 'AA',
  stops: 0,
  duration: 300,
  price: 200,
  rating: 4.0,
  available_seats: 10,
  class: 'economy',
  ...overrides,
});

const state = (overrides: Partial<FlightRegistryState> = {}): FlightRegistryState => ({
  listed: true,
  reservable: true,
  contract_flight_id: 'FL-1',
  available_seats: 10,
  ...overrides,
});

describe('flightInventoryInconsistencyKind', () => {
  it('returns null for consistent inventory', () => {
    expect(flightInventoryInconsistencyKind(flight(), state())).toBeNull();
  });

  it('flags a flight with no on-chain state', () => {
    expect(flightInventoryInconsistencyKind(flight(), undefined)).toBe('missing_state');
  });

  it('flags listed-but-not-reservable and unlisted flights', () => {
    expect(
      flightInventoryInconsistencyKind(flight(), state({ reservable: false })),
    ).toBe('not_reservable');
    expect(
      flightInventoryInconsistencyKind(flight(), state({ listed: false })),
    ).toBe('not_listed');
  });

  it('flags seat-count drift beyond the tolerance', () => {
    expect(
      flightInventoryInconsistencyKind(
        flight({ available_seats: 10 }),
        state({ available_seats: 10 + SEAT_COUNT_DRIFT_TOLERANCE + 1 }),
      ),
    ).toBe('seat_count_drift');
    expect(
      flightInventoryInconsistencyKind(
        flight({ available_seats: 10 }),
        state({ available_seats: 10 + SEAT_COUNT_DRIFT_TOLERANCE }),
      ),
    ).toBeNull();
  });
});

describe('summarizeInventoryConsistency', () => {
  it('counts each inconsistency kind', () => {
    const flights = [
      flight({ id: 'ok' }),
      flight({ id: 'gone' }),
      flight({ id: 'drift', available_seats: 50 }),
    ];
    const states: Record<string, FlightRegistryState> = {
      ok: state({ contract_flight_id: 'ok' }),
      drift: state({ contract_flight_id: 'drift', available_seats: 10 }),
      // 'gone' has no state
    };
    const summary = summarizeInventoryConsistency(flights, states, {
      recordMetrics: false,
    });
    expect(summary.checked).toBe(3);
    expect(summary.inconsistent).toBe(2);
    expect(summary.byKind.missing_state).toBe(1);
    expect(summary.byKind.seat_count_drift).toBe(1);
  });
});

describe('runFlightInventoryConsistencyCheck', () => {
  it('returns a zero summary when there is no repository inventory', async () => {
    const summary = await runFlightInventoryConsistencyCheck({
      listFlights: async () => [],
    });
    expect(summary.checked).toBe(0);
    expect(summary.inconsistent).toBe(0);
  });

  it('summarizes mismatches from injected dependencies', async () => {
    const summary = await runFlightInventoryConsistencyCheck({
      listFlights: async () => [flight({ id: 'FL-1' }), flight({ id: 'FL-2' })],
      getStates: async () => ({
        'FL-1': state({ contract_flight_id: 'FL-1' }),
        // FL-2 missing on-chain
      }),
    });
    expect(summary.checked).toBe(2);
    expect(summary.inconsistent).toBe(1);
    expect(summary.byKind.missing_state).toBe(1);
  });
});

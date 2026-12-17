import {
  assertDevelopmentSeedEnvironment,
  buildDevelopmentSeedPlan,
  selectUnseededRows,
} from '../../src/db/seeds/developmentSeedPlan';

describe('development seed plan (#1026)', () => {
  it('is deterministic and covers representative booking states', () => {
    const first = buildDevelopmentSeedPlan();
    const second = buildDevelopmentSeedPlan();

    expect(second).toEqual(first);
    expect(new Set(first.flights.map((flight) => flight.fromAirport)).size).toBeGreaterThan(1);
    expect(new Set(first.bookings.map((booking) => booking.status))).toEqual(
      new Set(['created', 'awaiting_payment', 'confirmed', 'cancelled']),
    );
  });

  it('links each booking to an included flight, passenger, and wallet account', () => {
    const plan = buildDevelopmentSeedPlan();
    const flightIds = new Set(plan.flights.map((flight) => flight.id));
    const passengerIds = new Set(plan.passengers.map((passenger) => passenger.id));
    const walletAddresses = new Set(plan.users.map((user) => user.walletAddress));

    for (const booking of plan.bookings) {
      expect(flightIds.has(booking.flightId)).toBe(true);
      expect(passengerIds.has(booking.passengerId)).toBe(true);
      expect(walletAddresses.has(booking.walletAddress)).toBe(true);
      expect(booking.idempotencyKey).toMatch(/^dev-seed-/);
      expect(booking).not.toHaveProperty('stripeClientSecret');
    }
  });

  it('permits local development only and refuses test, staging, production, or unset environments', () => {
    expect(() => assertDevelopmentSeedEnvironment('development')).not.toThrow();
    for (const environment of ['test', 'staging', 'production', undefined]) {
      expect(() => assertDevelopmentSeedEnvironment(environment)).toThrow('NODE_ENV=development');
    }
  });

  it('selects only missing IDs so repeated seeding does not duplicate rows', () => {
    const planned = [{ id: 'one' }, { id: 'two' }, { id: 'three' }];

    expect(selectUnseededRows(planned, ['one', 'three'])).toEqual([{ id: 'two' }]);
    expect(selectUnseededRows(planned, ['one', 'two', 'three'])).toEqual([]);
  });
});
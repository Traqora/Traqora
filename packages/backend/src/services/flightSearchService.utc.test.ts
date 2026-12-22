import { airportLocalDisplayContext } from './flightSearchService';

describe('flight UTC and airport-local time context (#1054)', () => {
  it('formats UTC instants using validated airport time zones across DST', () => {
    const summer = airportLocalDisplayContext({
      id: 'flight-1',
      from: 'JFK',
      to: 'LHR',
      date: '2026-07-01',
      departure_time: '2026-07-01T14:00:00.000Z',
      arrival_time: '2026-07-01T22:00:00.000Z',
      airline: 'AA',
      stops: 0,
      duration: 480,
      price: 250,
      rating: 0,
      available_seats: 2,
      class: 'economy',
    });

    expect(summer.departure_time_zone).toBe('America/New_York');
    expect(summer.departure_local_time).toContain('10:00');
    expect(summer.arrival_time_zone).toBe('Europe/London');
    expect(summer.arrival_local_time).toContain('23:00');
  });

  it('uses explicit UTC context when an airport code is not in the registry', () => {
    const context = airportLocalDisplayContext({
      id: 'flight-2',
      from: 'ZZZ',
      to: 'LHR',
      date: '2026-07-01',
      departure_time: '2026-07-01T14:00:00.000Z',
      airline: 'AA',
      stops: 0,
      duration: 60,
      price: 100,
      rating: 0,
      available_seats: 1,
      class: 'economy',
    });

    expect(context.departure_time_zone).toBe('UTC');
    expect(context.departure_local_time).toContain('14:00');
  });
});
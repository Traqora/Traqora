import {
  ItinerarySegmentValidationError,
  assertValidItinerarySegments,
  validateOfferSegments,
  validateSearchSegments,
} from '../src/services/itinerarySegments';

const searchSegment = (overrides = {}) => ({
  origin: 'JFK',
  destination: 'LAX',
  date: '2026-06-01',
  ...overrides,
});

describe('validateSearchSegments', () => {
  it('accepts a valid two-segment itinerary', () => {
    expect(
      validateSearchSegments([
        searchSegment(),
        searchSegment({ origin: 'LAX', destination: 'JFK', date: '2026-06-10' }),
      ]),
    ).toEqual([]);
  });

  it('rejects same-airport and malformed segments', () => {
    const violations = validateSearchSegments([
      searchSegment({ origin: 'JFK', destination: 'JFK' }),
      searchSegment({ origin: 'ZZZ', destination: 'LAX', date: 'not-a-date' }),
    ]);
    expect(violations.length).toBeGreaterThanOrEqual(3);
  });

  it('rejects segments whose dates go backwards', () => {
    const violations = validateSearchSegments([
      searchSegment({ date: '2026-06-10' }),
      searchSegment({ date: '2026-06-01' }),
    ]);
    expect(violations.some((v) => v.includes('before the previous'))).toBe(true);
  });
});

describe('validateOfferSegments', () => {
  const offerSegment = (dep: string, arr: string, origin = 'JFK', dest = 'LHR') => ({
    departure: { iataCode: origin, at: dep },
    arrival: { iataCode: dest, at: arr },
  });

  it('accepts a connecting itinerary', () => {
    expect(
      validateOfferSegments([
        offerSegment('2026-06-01T09:00:00', '2026-06-01T13:00:00', 'JFK', 'ORD'),
        offerSegment('2026-06-01T15:00:00', '2026-06-02T06:00:00', 'ORD', 'LHR'),
      ]),
    ).toEqual([]);
  });

  it('rejects arrival before departure and broken connections', () => {
    const violations = validateOfferSegments([
      offerSegment('2026-06-01T18:00:00', '2026-06-01T09:00:00'),
      offerSegment('2026-06-01T10:00:00', '2026-06-01T14:00:00', 'CDG', 'JFK'),
    ]);
    expect(violations.some((v) => v.includes('not after departure'))).toBe(true);
    expect(violations.some((v) => v.includes('does not connect'))).toBe(true);
  });

  it('rejects malformed IATA codes', () => {
    const violations = validateOfferSegments([
      offerSegment('2026-06-01T09:00:00', '2026-06-01T13:00:00', 'J1', 'XX1'),
    ]);
    expect(violations.length).toBeGreaterThanOrEqual(2);
  });
});

describe('assertValidItinerarySegments', () => {
  it('throws a typed error carrying violations', () => {
    expect(() =>
      assertValidItinerarySegments([searchSegment({ origin: 'JFK', destination: 'JFK' })]),
    ).toThrow(ItinerarySegmentValidationError);
    try {
      assertValidItinerarySegments([searchSegment({ origin: 'JFK', destination: 'JFK' })]);
    } catch (error) {
      expect((error as ItinerarySegmentValidationError).code).toBe('ITINERARY_SEGMENT_INVALID');
      expect((error as ItinerarySegmentValidationError).statusCode).toBe(400);
    }
  });
});

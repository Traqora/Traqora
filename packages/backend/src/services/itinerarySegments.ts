/**
 * Flight itinerary segment validation.
 *
 * Two segment shapes flow through the system:
 *  - search segments (`origin`/`destination`/`date`) submitted to the
 *    multi-city endpoint
 *  - provider offer segments (`departure`/`arrival` with IATA + local time)
 *    returned by suppliers such as Amadeus
 *
 * Both are checked before they are trusted: airports must be canonical IATA
 * codes, a segment cannot fly to where it started, times must be ordered,
 * and connecting segments must chain arrival → departure.
 */

import { requireAirport } from './airports/airportRegistry';

export const ITINERARY_SEGMENT_INVALID = 'ITINERARY_SEGMENT_INVALID';

export class ItinerarySegmentValidationError extends Error {
  readonly code = ITINERARY_SEGMENT_INVALID;
  readonly statusCode = 400;
  readonly violations: string[];
  readonly details: unknown;

  constructor(violations: string[]) {
    super(`Invalid itinerary segments: ${violations.join('; ')}`);
    this.name = 'ItinerarySegmentValidationError';
    this.violations = violations;
    this.details = { code: ITINERARY_SEGMENT_INVALID, violations };
  }
}

/** Shape shared by multi-city search segments. */
export interface SearchSegmentLike {
  origin?: string;
  destination?: string;
  date?: string;
}

/** Shape shared by provider offer segments (Amadeus and friends). */
export interface OfferSegmentLike {
  departure?: { iataCode?: string; at?: string };
  arrival?: { iataCode?: string; at?: string };
}

const IATA_PATTERN = /^[A-Z]{3}$/;

const isIata = (code: string | undefined, canonical = true): boolean => {
  const normalized = code?.trim().toUpperCase() ?? '';
  if (!IATA_PATTERN.test(normalized)) return false;
  if (!canonical) return true;
  try {
    requireAirport(normalized);
    return true;
  } catch {
    return false;
  }
};

const isValidDate = (date: string | undefined): boolean => {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

/**
 * Validate multi-city/search segments. Returns a list of violations; an
 * empty list means the segments are usable.
 */
export const validateSearchSegments = (
  segments: SearchSegmentLike[],
): string[] => {
  const violations: string[] = [];
  let previousDate: string | null = null;

  segments.forEach((segment, index) => {
    const label = `segment ${index + 1}`;
    const origin = segment.origin?.trim().toUpperCase();
    const destination = segment.destination?.trim().toUpperCase();

    if (!origin || !isIata(origin)) {
      violations.push(`${label}: origin is not a valid IATA airport code`);
    }
    if (!destination || !isIata(destination)) {
      violations.push(`${label}: destination is not a valid IATA airport code`);
    }
    if (origin && destination && origin === destination) {
      violations.push(`${label}: origin and destination are the same airport`);
    }
    if (!isValidDate(segment.date)) {
      violations.push(`${label}: date must be a valid YYYY-MM-DD date`);
    } else if (previousDate && segment.date! < previousDate) {
      violations.push(`${label}: departure date is before the previous segment's date`);
    }
    if (segment.date) previousDate = segment.date;
  });

  return violations;
};

/**
 * Validate provider offer segments. Checks IATA codes, that each segment
 * departs before it arrives, and that consecutive segments connect
 * (arrival airport of one equals departure airport of the next).
 */
export const validateOfferSegments = (
  segments: OfferSegmentLike[],
): string[] => {
  const violations: string[] = [];

  segments.forEach((segment, index) => {
    const label = `segment ${index + 1}`;
    const origin = segment.departure?.iataCode?.trim().toUpperCase();
    const destination = segment.arrival?.iataCode?.trim().toUpperCase();
    const departureAt = segment.departure?.at;
    const arrivalAt = segment.arrival?.at;

    // Provider offers may reference airports outside the canonical search
    // registry, so only the IATA shape is enforced here — connectivity and
    // time ordering below are the checks that catch real corruption.
    if (!origin || !isIata(origin, false)) {
      violations.push(`${label}: departure airport is not a valid IATA code`);
    }
    if (!destination || !isIata(destination, false)) {
      violations.push(`${label}: arrival airport is not a valid IATA code`);
    }
    if (origin && destination && origin === destination) {
      violations.push(`${label}: departure and arrival airports are the same`);
    }

    const dep = departureAt ? Date.parse(departureAt) : NaN;
    const arr = arrivalAt ? Date.parse(arrivalAt) : NaN;
    if (Number.isNaN(dep) || Number.isNaN(arr)) {
      violations.push(`${label}: departure/arrival times are missing or unparseable`);
    } else if (arr <= dep) {
      violations.push(`${label}: arrival is not after departure`);
    }

    const previous = segments[index - 1];
    if (previous) {
      const prevArrival = previous.arrival?.iataCode?.trim().toUpperCase();
      if (prevArrival && origin && prevArrival !== origin) {
        violations.push(
          `${label}: does not connect — previous segment arrives at ${prevArrival}, this one departs ${origin}`,
        );
      }
    }
  });

  return violations;
};

/** Throws ItinerarySegmentValidationError when violations exist. */
export const assertValidItinerarySegments = (
  segments: SearchSegmentLike[] | OfferSegmentLike[],
  kind: 'search' | 'offer' = 'search',
): void => {
  const violations =
    kind === 'offer'
      ? validateOfferSegments(segments as OfferSegmentLike[])
      : validateSearchSegments(segments as SearchSegmentLike[]);
  if (violations.length > 0) {
    throw new ItinerarySegmentValidationError(violations);
  }
};

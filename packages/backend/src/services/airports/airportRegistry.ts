/**
 * Canonical airport records (#1048).
 *
 * The single source of truth for which airports Traqora v1 can search, and for
 * their display name, location and time zone. Input is trimmed and upper-cased.
 *
 * Failure cases
 * -------------
 * - `MALFORMED_AIRPORT_CODE`: the value is not three ASCII letters.
 * - `UNKNOWN_AIRPORT_CODE`: well formed, but there is no canonical record.
 *   Nothing is guessed: no placeholder name and no UTC fallback.
 */

import { BadRequestError } from '../../utils/errors';
import { AIRPORT_ROWS } from './airportData';

export interface AirportRecord {
  /** IATA code, always upper case. */
  code: string;
  icao: string;
  name: string;
  city: string;
  /** ISO 3166-1 alpha-2 country code. */
  country: string;
  latitude: number;
  longitude: number;
  /** IANA time zone identifier. */
  timeZone: string;
}

export type AirportCodeErrorReason = 'MALFORMED_AIRPORT_CODE' | 'UNKNOWN_AIRPORT_CODE';

export class AirportCodeError extends BadRequestError {
  constructor(readonly reason: AirportCodeErrorReason, message: string) {
    super(message, { reason });
    this.name = 'AirportCodeError';
  }
}

const AIRPORTS: ReadonlyMap<string, Readonly<AirportRecord>> = new Map(
  AIRPORT_ROWS.map(([code, icao, name, city, country, latitude, longitude, timeZone]) => [
    code,
    Object.freeze({ code, icao, name, city, country, latitude, longitude, timeZone }),
  ]),
);

/** Shown by the airport picker before the traveler types anything. */
const POPULAR_CODES = ['JFK', 'LAX', 'ORD', 'MIA', 'SFO', 'LAS', 'SEA', 'DEN'];

/** Trim and upper-case a code; throws when it is not three ASCII letters. */
export function normalizeAirportCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new AirportCodeError(
      'MALFORMED_AIRPORT_CODE',
      'Airport code must be a three-letter IATA code',
    );
  }
  return code;
}

/** Non-throwing lookup: undefined for malformed and unknown codes alike. */
export function findAirport(value: unknown): Readonly<AirportRecord> | undefined {
  return typeof value === 'string' ? AIRPORTS.get(value.trim().toUpperCase()) : undefined;
}

/** Resolve a code to its canonical record, or throw `AirportCodeError`. */
export function requireAirport(value: unknown): Readonly<AirportRecord> {
  const code = normalizeAirportCode(value);
  const airport = AIRPORTS.get(code);
  if (!airport) {
    throw new AirportCodeError('UNKNOWN_AIRPORT_CODE', `Unknown airport code: ${code}`);
  }
  return airport;
}

export function listAirports(): Readonly<AirportRecord>[] {
  return [...AIRPORTS.values()];
}

const searchable = (value: string): string =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Accent-insensitive match on code, city and name; exact code matches come
 * first. An empty query returns the popular airports.
 */
export function searchAirports(query: string): Readonly<AirportRecord>[] {
  const needle = searchable(query.trim());
  if (!needle) return POPULAR_CODES.map((code) => requireAirport(code));

  return listAirports()
    .filter((airport) =>
      [airport.code, airport.city, airport.name].some((field) => searchable(field).includes(needle)),
    )
    .sort(
      (a, b) =>
        Number(b.code.toLowerCase() === needle) - Number(a.code.toLowerCase() === needle) ||
        a.code.localeCompare(b.code),
    );
}

/** Offset of `timeZone` from UTC, in milliseconds, at the given instant. */
function zoneOffsetMs(timeZone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return (
    Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) -
    instant
  );
}

/**
 * Convert an airport-local wall-clock time ("2026-11-15T10:00:00") to the
 * instant it denotes. Timestamps that already carry `Z` or an offset are
 * honoured as they are. Returns null when the value is not a timestamp.
 */
export function airportLocalToInstant(localTime: string, airport: AirportRecord): Date | null {
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(localTime);
  if (!hasOffset && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(localTime)) return null;

  const wallClock = Date.parse(hasOffset ? localTime : `${localTime}Z`);
  if (Number.isNaN(wallClock)) return null;
  if (hasOffset) return new Date(wallClock);

  // The second pass corrects the guess when it lands across a DST change.
  const guess = wallClock - zoneOffsetMs(airport.timeZone, wallClock);
  return new Date(wallClock - zoneOffsetMs(airport.timeZone, guess));
}

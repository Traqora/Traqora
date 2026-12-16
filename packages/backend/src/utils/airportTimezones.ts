/**
 * Airport-local time helpers.
 *
 * Flight times are stored as absolute instants (timestamptz), but travelers
 * think in airport-local time. These helpers resolve an IATA airport code to
 * its IANA time zone and render an instant with an explicit zone label, e.g.
 * "21 Oct 2025, 18:35 GMT+1".
 *
 * Zones come from the canonical airport records (#1048). Unknown codes fall
 * back to UTC so the displayed instant is always correct and explicitly
 * labeled.
 */

import { listAirports } from '../services/airports/airportRegistry';

/** Closed airports: not searchable, but past itineraries still display them. */
const RETIRED_AIRPORT_TIMEZONES = { REP: 'Asia/Phnom_Penh', TXL: 'Europe/Berlin' };

const AIRPORT_TIMEZONES: Readonly<Record<string, string>> = {
  ...RETIRED_AIRPORT_TIMEZONES,
  ...Object.fromEntries(listAirports().map(({ code, timeZone }) => [code, timeZone])),
};

/**
 * Resolve an IATA airport code (case-insensitive) to its IANA time zone.
 * Returns undefined for unknown or missing codes.
 */
export function airportTimeZone(airportCode: string | null | undefined): string | undefined {
  if (!airportCode) return undefined;
  return AIRPORT_TIMEZONES[airportCode.trim().toUpperCase()];
}

export interface AirportLocalTime {
  /** IANA time zone actually used ('UTC' when the airport is unknown). */
  timeZone: string;
  /** Human-readable local time with an explicit zone label, e.g. "21 Oct 2025, 18:35 GMT+1". */
  localTime: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Format an instant in the local time of the given airport.
 *
 * The returned `localTime` always carries an explicit zone label so callers
 * never show an ambiguous wall-clock time. Unknown airports fall back to UTC.
 * Invalid timestamps are returned unchanged.
 */
export function formatAirportLocalTime(
  isoTimestamp: string,
  airportCode: string | null | undefined
): AirportLocalTime {
  const timeZone = airportTimeZone(airportCode) ?? 'UTC';
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return { timeZone, localTime: isoTimestamp };
  }
  return { timeZone, localTime: formatterFor(timeZone).format(date) };
}

/** True when the airport code has a known IANA time zone mapping. */
export function hasAirportTimeZone(airportCode: string | null | undefined): boolean {
  return airportTimeZone(airportCode) !== undefined;
}

export { AIRPORT_TIMEZONES };
export default { airportTimeZone, formatAirportLocalTime, hasAirportTimeZone, AIRPORT_TIMEZONES };

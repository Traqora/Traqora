import {
  Flight,
  FlightKeysetCursor,
  FlightSortBy,
  SortOrder,
} from '../types/flight';

/**
 * Shared keyset-pagination helpers for flight search.
 *
 * The repository providers order by `(sort column <dir>, id ASC)`, so a cursor
 * is "after" a flight when the sort value compares later in the requested
 * direction, or — on a tie — when the flight id is greater (ids always break
 * ties ascending, regardless of sort direction).
 */

/** Value of the active sort column for one flight, in cursor-storable form. */
export const flightSortValue = (flight: Flight, sortBy: FlightSortBy): number | string => {
  switch (sortBy) {
    case 'duration':
      return flight.duration;
    case 'departure_time':
      return new Date(flight.departure_time).toISOString();
    case 'rating':
      return flight.rating;
    case 'price':
    default:
      return flight.price;
  }
};

const compareSortValues = (
  left: number | string,
  right: number | string,
  sortBy: FlightSortBy,
): number => {
  if (sortBy === 'departure_time') {
    return Date.parse(String(left)) - Date.parse(String(right));
  }
  return Number(left) - Number(right);
};

/** True when `flight` sorts strictly after the keyset `cursor` position. */
export const isAfterKeysetCursor = (
  flight: Flight,
  cursor: FlightKeysetCursor,
  sortBy: FlightSortBy,
  sortOrder: SortOrder,
): boolean => {
  const direction = sortOrder === 'asc' ? 1 : -1;
  const diff = compareSortValues(flightSortValue(flight, sortBy), cursor.sortValue, sortBy);

  if (diff !== 0) {
    return diff * direction > 0;
  }

  // Plain code-unit comparison, matching Postgres uuid/text ordering for the
  // id tiebreak (localeCompare would be locale-dependent).
  if (flight.id === cursor.id) return false;
  return flight.id > cursor.id;
};

# Canonical airport records

Issue #1048. `packages/backend/src/services/airports/` holds one record per
supported airport: IATA and ICAO codes, name, city, ISO country, coordinates and
IANA time zone. Airport lookup, flight search, the Amadeus adapter and
airport-local time formatting all read from it.

## Validation

Codes are trimmed and upper-cased. Flight search and multi-city search return
HTTP 400 for:

| Input | Message |
| --- | --- |
| Not three letters (`J1K`, `JFKX`) | `Airport code must be a three-letter IATA code` |
| No canonical record (`ZZZ`) | `Unknown airport code: ZZZ` |

**A real airport without a record is also rejected**, so add the record before
selling flights from a new airport.

`GET /api/v1/flights/airports?q=` matches code, city and name, ignoring accents,
and returns full records.

## Adding an airport

Add a row to `airportData.ts`, in code order. Take the codes, name, country and
coordinates from [OurAirports](https://ourairports.com/data/) (public domain) and
the time zone from the IANA database. `airportRegistry.test.ts` checks the format
and that the time zone exists.

When an airport closes, remove its row and add its time zone to
`RETIRED_AIRPORT_TIMEZONES` in `airportTimezones.ts`, so past itineraries still
show local time.

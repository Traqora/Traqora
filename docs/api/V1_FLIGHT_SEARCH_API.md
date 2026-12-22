# V1 Flight Search API

This document covers the public V1 airport lookup and search endpoints. It
describes search only; a returned offer is not an airline reservation or
ticket. API deployments may have different supplier inventory and availability.

Base URL: `https://<deployment>/api/v1/flights`

## Correlation

Every response includes `X-Correlation-ID`. A syntactically safe caller value
from the request's `X-Correlation-ID` header is echoed; otherwise the backend
generates a UUID. The value also appears as `requestId` in API error bodies and
in structured request/provider logs. Browser clients can read the response
header through CORS. Use it when reporting a search problem; do not put names,
email addresses, booking data, or other personal information in the header.

## Airport lookup

`GET /api/v1/flights/airports?q=<text>` returns
`{ "success": true, "data": [...] }`. Matching is case-insensitive and
accent-insensitive against IATA code, city, and airport name; an empty query
returns the configured popular airports. Each canonical record includes code,
ICAO code, name, city, country code, coordinates, and IANA time zone. Search
forms should submit only a code present in these results. Unknown or malformed
airport codes are rejected by search validation.

## One-way search

`GET /api/v1/flights/search` and `POST /api/v1/flights/search/one-way` run a
synchronous one-way search. GET accepts criteria as query parameters; POST
accepts JSON. Both return `{ "data": [<flight>...], "pagination": {...} }`.

| Field | Constraints |
| --- | --- |
| `from` and `to` (or `origin` and `destination`) | Canonical three-letter airport codes; provide one complete route pair. |
| `date` | `YYYY-MM-DD` departure date. |
| `passengers` | Integer from 1 through 9. |
| `class` | `economy`, `premium_economy`, `business`, or `first`; defaults to economy. |
| `page_size` | Integer from 1 through 100; defaults to 20. |
| `sort` | `price`, `duration`, `departure_time`, or `rating`; defaults to price. |
| `sort_order` | `asc` or `desc`. |
| `cursor` | Opaque keyset cursor from the previous page. Keep sort, order, and page size unchanged when continuing. |
| `price_min`, `price_max`, `duration_max` | Optional filters; minimum cannot exceed maximum. |
| `airlines`, `stops` | GET accepts comma-separated values; POST accepts a comma-separated string or an array. Airline codes are two alphanumeric characters; stop counts are 0, 1, or 2. |
| `currency` | Three-letter display currency. It does not choose a settlement asset. |

Pagination metadata contains `next_cursor` (null when finished), `has_more`,
and `page_size`. The cursor is tied to the current sort, order, and page size.
Only `tripType: "one_way"` is accepted on these endpoints; use the round-trip
endpoint for a return journey. Unsupported combinations return HTTP 400 with
code `UNSUPPORTED_SEARCH_COMBINATION`.

When failover search succeeds after one or more providers fail, the response
may also include `provider_results: { complete, succeeded, failed }`. This
summary contains counts only; it does not expose provider names or failure
details. `complete: false` means the returned offers may not represent all
available inventory. Clients should retain the offers, identify them as
incomplete, and offer a retry rather than presenting them as a complete result
set. When every provider fails, the endpoint returns the documented supplier
error instead of an empty successful result.

Price and duration sorting are stable across pages: ties use the original
flight identifier in ascending order, independent of sort direction. Supplier
offer identifiers remain unchanged in each returned flight and are not used as
global flight identifiers.

## Round-trip search

`POST /api/v1/flights/search/round-trip` accepts the one-way search fields plus
`returnDate` and optional independent `outbound_cursor` and `inbound_cursor`.
`date` and `returnDate` must be real calendar dates, and the return date must
follow the outbound date. Use distinct origin and destination airports. Each
leg returns its own page, bounded by `page_size` (1-100):

```json
{
  "outbound": { "data": [], "pagination": {} },
  "inbound": { "data": [], "pagination": {} }
}
```

The two legs are separate searches, not a protected connection or a guaranteed
combined fare. Each leg's cursor is independent. A malformed request returns
HTTP 400; supplier failure uses the documented supplier error contract.

## Multi-city search

`POST /api/v1/flights/multi-city` accepts `segments`, `passengers`, and optional
`sortBy`/`sortOrder`. Each segment has `origin`, `destination`, `date`,
`passengers`, and optional `travelClass`. There must be at least two segments
and no more than the configured `MAX_SEGMENTS`. The response is
`{ "success": true, "data": { "segments": [...], "totalPrice": ..., "totalDuration": ..., "isOpenJaw": ... } }`.
Invalid airports, dates, passenger counts, or segment counts return HTTP 400.

## Asynchronous search

- `POST /api/v1/flights/search/jobs` accepts the one-way JSON criteria and
  returns HTTP 202 with a job ID.
- `GET /api/v1/flights/search/jobs/{id}` returns the current job state and
  result when complete.
- `GET /api/v1/flights/search/jobs/{id}/events` streams progress and terminal
  events using Server-Sent Events.
- `POST /api/v1/flights/search/jobs/{id}/cancel` requests cancellation.

Jobs are scoped to the authenticated user/wallet or, for anonymous requests,
the client IP. A job not owned by the caller returns 404. Request and provider
errors produce a failed job event; a disconnected browser does not imply the
search completed successfully.

## Rate limits and errors

Search routes are limited per authenticated user or anonymous client IP:

| Tier | Requests per 60 seconds |
| --- | ---: |
| Anonymous | 30 |
| Authenticated | 120 |
| Premium | 300 |

Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and
`X-RateLimit-Reset`. HTTP 429 also includes `Retry-After` seconds. Validation
failures return HTTP 400; supplier outages retain their stable codes and
statuses documented in [Supplier Errors](./SUPPLIER_ERRORS.md). Error bodies
include a `requestId` matching `X-Correlation-ID`.

## Cache and offer freshness

Search cache keys include normalized route/date and a digest of every remaining
search criterion. The default cache TTL is 300 seconds, bounded by the earliest
`offerExpiresAt` among bookable results; results with missing or already expired
offer references are not cached. Cache values contain search results and
opaque offer references only, never passenger records. Inventory, schedule,
price, or exchange-rate changes invalidate the affected search scope (or all
search scopes when the route cannot be determined). See the [search cache
policy](../search_cache_slo.md). Always revalidate an offer at checkout; a
search response does not reserve inventory.

The machine-readable specification is served at `/api/openapi.json` and the
interactive reference at `/api/docs`.
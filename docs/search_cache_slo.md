# Search Cache Hit-Rate SLO

## Overview
Traqora defines a Service Level Objective (SLO) for the search cache hit-rate to ensure low-latency query performance and efficient backend resource utilization.

## Contract
- **Target Hit-Rate**: >= 85% over a sliding 5-minute window.
- **Inputs**: Search cache hit/miss increment events.
- **Outputs**: Current hit-rate ratio (0.0 to 1.0), SLO compliance boolean (`slo_met`).
- **Error Cases**: Zero total requests returns a hit-rate of 0.0 with `slo_met: true` (no violation on empty traffic).

## Operator Guide
Monitor the `/metrics/search-cache-slo` endpoint or internal metric collector to verify compliance.

## V1 Search Result Cache Policy (#1065)

- Cache only normalized flight-search responses and opaque server-side offer
	references. Search cache values must not contain passenger records, account
	details, payment data, or credentials.
- Cache keys include route and departure date plus a digest of passengers,
	cabin, filters, sorting, page size, and cursor. Different search criteria do
	not share a cached result.
- The configured search cache TTL defaults to 300 seconds. When results include
	booking-ready offers, the effective TTL is capped at the earliest
	`offerExpiresAt`; a missing or invalid expiry on a booking reference disables
	caching for that response. Expired offers are never kept in a fresh cache
	entry.
- Revalidate the opaque offer reference, inventory, and price at checkout.
	Cached search data does not reserve seats or guarantee a fare.
- Flight create/update/schedule paths evict the affected route/date scope.
	Exchange-rate changes evict all flight-search entries. If the route is
	unknown, invalidation falls back to the full flight-search namespace.
- Redis read/write failures are non-fatal: search recomputes when reads fail,
	and a write failure does not fail the request. Cache state is never the
	authority for a booking or payment.

Implementation: `packages/backend/src/services/cache.ts`,
`packages/backend/src/services/flightSearchService.ts`, and
`packages/backend/src/cache/searchCache.ts`.

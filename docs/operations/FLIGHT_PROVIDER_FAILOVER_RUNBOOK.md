# Flight Provider Failover — Operator Runbook (#779)

Flight search no longer depends on a single data source. This runbook explains
how the failover chain behaves, how to tell which provider served a request,
and what to do when the chain exhausts.

## How the chain works

`createDefaultFlightSearchService()` (in
`packages/backend/src/services/flightSearchService.ts`) builds an ordered
provider chain behind the existing `OffchainFlightDataProvider` seam:

1. **`offchain-repository`** — the local flight repository (primary; unchanged
   behaviour when it is healthy).
2. **`amadeus`** — the Amadeus flight-offers API (secondary; joined only when
   `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are configured).

Providers are tried strictly in order for each search. The first success wins;
later providers are not invoked for that call. No retries happen *within* a
provider — each provider owns its own retry policy; the chain only switches
sources.

### How a search maps to Amadeus (#1042)

- Cabin, nonstop-only, maximum price and airline filters are sent to Amadeus.
  Minimum price, maximum duration, other stop counts and sorting are applied to
  the response, using up to 250 offers.
- Prices are requested in USD and reported per traveler. Offers in another
  currency are dropped.
- Airports must have a [canonical record](./CANONICAL_AIRPORTS.md).
- An Amadeus failure now counts as a failed attempt. Previously it looked like a
  successful search with no flights.

## What you will see in logs

- Normal single-provider success → `Flight provider succeeded` (debug).
- Failover happened → `Flight provider failover succeeded (#779)` (warn) with
  `providerUsed` and `failedOverFrom` — **alert on a rising rate of these**;
  sustained failover means the repository is degraded even though users see
  results.
- Chain exhausted → the search fails with
  `All flight providers failed (<providers tried>): <last error>`
  (`FlightProviderUnavailableError`). The client receives a stable supplier
  error (HTTP 422, 503 or 504) instead of this message; see
  [SUPPLIER_ERRORS.md](../api/SUPPLIER_ERRORS.md).
- Supplier call failed → `Amadeus flight search failed` (error) with `code`,
  `supplierStatus` and `attempts`.
- Supplier call retried → `Retrying supplier request` (warn) with `attempt`,
  `maxAttempts` and `delayMs`.

`traqora_supplier_attempts_total{supplier, operation, outcome}` counts every call
sent to the supplier, retries included. `outcome` is `success` or an error code.

## Supplier request limits

Each Amadeus search runs under these rules:

- **Deadline.** Token, queueing, attempts and backoff share
  `AMADEUS_DEADLINE_MS`. When it expires, the in-flight call is aborted.
- **Cancellation.** If the client disconnects, the search leaves the queue, its
  in-flight call is aborted, and no retry or further provider is tried.
- **Retries.** Only reads and token requests are retried, and only after
  timeouts, network errors, 5xx and 429, up to `AMADEUS_MAX_RETRIES` times. A
  retry that could not start before the deadline is skipped.
- **Throttle.** Concurrency, queue length and request rate are bounded. After a
  429 no request is sent until `Retry-After` has passed (1s if absent, 60s at
  most).
- **Circuit breaker.** Only outages and timeouts count as failures. Invalid
  requests, throttling and cancellations do not.

Limits are **per backend process**. With N instances the supplier account sees up
to N times the configured rate, so divide the account quota by N.

## Environment variables

| Variable                 | Effect                                                       |
| ------------------------ | ------------------------------------------------------------ |
| `AMADEUS_CLIENT_ID` / `AMADEUS_CLIENT_SECRET` | when both are set, the Amadeus secondary joins the failover chain; unset keeps dev/test single-provider |
| `AMADEUS_BASE_URL`       | override Amadeus endpoint (default `https://test.api.amadeus.com`) |
| `AMADEUS_TIMEOUT_MS`     | per-request timeout (default `30000`). Keep it below `AMADEUS_DEADLINE_MS` so a timed-out attempt can be retried |
| `AMADEUS_DEADLINE_MS`    | total budget for one search (default `30000`) |
| `AMADEUS_MAX_RETRIES`    | retries after the first attempt, 0-5 (default `2`) |
| `AMADEUS_MAX_CONCURRENT_REQUESTS` | requests in flight per process (default `5`) |
| `AMADEUS_MAX_QUEUED_REQUESTS` | requests waiting per process; more are rejected (default `50`) |
| `AMADEUS_MAX_REQUESTS_PER_SECOND` | request starts per second per process (default `10`) |

## Diagnosis

1. **Users report search errors (503/504).** Grep for
   `Flight provider failover succeeded (#779)` — if present, the primary is
   failing and some requests are surviving on Amadeus; check DB/pool health.
   If absent and errors show `All flight providers failed`, both sources are
   down — check Postgres and the Amadeus status page.
2. **Failover rate climbing.** The repository provider is unhealthy (slow
   queries, pool exhaustion). This does not page anyone by itself, but treat a
   sustained climb as a DB incident: check connection-pool metrics and slow
   query logs before users notice.
3. **`supplierStatus: 401` in the logs.** Credentials expired/rotated — update
   `AMADEUS_CLIENT_ID`/`AMADEUS_CLIENT_SECRET` and restart; until then the
   chain behaves as single-provider (failover attempts fail fast).

4. **Rising `SUPPLIER_RATE_LIMITED`.** With `supplierStatus: 429` in the logs the
   account quota is exhausted: lower `AMADEUS_MAX_REQUESTS_PER_SECOND` or raise
   the quota. Without it our own queue is full: traffic exceeds the configured
   limits.

## Remediation

- **Primary degraded:** fix the database; no config change needed. The chain
  keeps absorbing failures in the meantime.
- **Need to take Amadeus out of the chain:** clear the credential env vars and
  restart — the factory reverts to the single-provider chain.
- **All providers down:** this is a full search outage. Escalate per
  [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md).

## Adding a provider (contributors)

Implement `OffchainFlightDataProvider` (one method: `search(criteria,
pagination)`), wrap it as `{ name, provider }` in
`createDefaultFlightSearchService()`, and place it in the chain according to
priority. Document the provider's mapping quirks in
`packages/backend/src/services/amadeus/amadeusFlightDataProvider.ts`-style
header comments, and add cases to
`packages/backend/tests/flightProviderFailover.test.ts`.

Regression tests: `packages/backend/tests/flightProviderFailover.test.ts`
(failover happy path, priority, all-failed error trail, Amadeus mapping and
failure modes).

# External Dependency Outage Exercise (Staging)

Purpose: verify Traqora degrades gracefully when an external dependency is
unavailable, and that recovery is automatic once the dependency returns.
Run this quarterly and after any change to a provider integration.

Scope: staging only. Never run fault injection against production.

## Dependency inventory

| Dependency | Env vars | Blast radius if down |
|------------|----------|----------------------|
| PostgreSQL | `DATABASE_URL` | Search, bookings, all persistence — hard down |
| Redis | `REDIS_URL`, `REDIS_CLUSTER_NODES` | Search cache, rate limits, Bull queues — degraded |
| MongoDB | `MONGO_URI` | Optional read-models/logging — degraded |
| Amadeus API | `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET`, `AMADEUS_BASE_URL`, `AMADEUS_TIMEOUT_MS` | Secondary flight provider — failover covers |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments — bookings affected |
| Stellar/Soroban RPC | `SOROBAN_RPC_URL` | On-chain settlement — retries/fee-bump path |
| Exchange-rate API | `CURRENCY_API_BASE_URL` | Fiat conversion — static fallback rates |
| CoinCap oracle | `ORACLE_API_URL` | Crypto rates/prices — cached/fallback rates |
| SendGrid / SMTP | `SENDGRID_API_KEY`, `EMAIL_PROVIDER` | Transactional email — queued/failed sends |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | SMS — failed sends |
| Firebase | `FIREBASE_SERVICE_ACCOUNT` | Push notifications — failed sends |

## Fault-injection methods

Pick per dependency; combine at most one infra fault + one provider fault
per exercise to keep signal clean.

1. **Unreachable endpoint** — point the env var at a dead address:
   `http://127.0.0.1:9` (discard port) or a reserved IP such as
   `http://10.255.255.1`. Works for `AMADEUS_BASE_URL`,
   `CURRENCY_API_BASE_URL`, `ORACLE_API_URL`, `SOROBAN_RPC_URL`.
2. **Timeout collapse** — set `AMADEUS_TIMEOUT_MS=1` (or equivalent client
   timeout) to simulate a hung provider.
3. **Bad credentials** — set `AMADEUS_CLIENT_SECRET=invalid` or an invalid
   `STRIPE_SECRET_KEY` to simulate auth rejection (HTTP 401/403 path).
4. **Infrastructure partition** — for Redis/Postgres use
   `docker compose -f docker-compose.prod.yml stop redis` (staging stack) or
   an `iptables -A OUTPUT -d <host> -j DROP` rule on the app container.
5. **Latency injection** — if Toxiproxy (or similar) is deployed in staging,
   add a toxic with 2–5 s latency and 1–5 % packet loss.

## Exercise checklist

For each scenario: apply the fault, run the verification probes, observe,
then remove the fault and confirm automatic recovery. Record results in the
exercise log at the bottom of this file.

### 1. Redis outage

- Fault: stop Redis / point `REDIS_URL` at `redis://127.0.0.1:9`.
- Verify:
  - `GET /api/v1/flights/search` still returns 200 (cache read-through falls
    back to the repository; see `getOrSetFlightSearchCache`).
  - Rate limiting still enforced (in-memory fallback or fail-open per
    `rate-limit-tiers` config — record which).
  - `bull` workers log queue connection errors but do not crash the API.
- Recovery: restart Redis; subsequent searches re-populate the cache
  (watch `flight-search` cache metrics/logs).

### 2. Amadeus outage (secondary provider)

- Fault: `AMADEUS_BASE_URL=http://127.0.0.1:9` with credentials set, or
  `AMADEUS_TIMEOUT_MS=1`.
- Verify:
  - Primary `offchain-repository` provider still serves `/flights/search`.
  - Failover logs show the Amadeus attempt failing and being skipped
    (`FailoverFlightDataProvider`).
  - No user-facing 5xx caused solely by the secondary provider.
- Recovery: restore `AMADEUS_BASE_URL`; next failover attempt succeeds.

### 3. Exchange-rate API outage

- Fault: `CURRENCY_API_BASE_URL=http://127.0.0.1:9`.
- Verify:
  - `GET /api/v1/flights/convert?amount=100&from=USD&to=EUR` still returns
    200 using `CurrencyService` fallback rates (logged as
    "using fallback").
  - `/flights/search?currency=EUR` still converts with fallback rates.
  - `ConversionResult.isStale`/rate-age fields behave per service contract.
- Recovery: restore URL; rates refresh on next cache miss (5 min TTL).

### 4. CoinCap oracle outage

- Fault: `ORACLE_API_URL=http://127.0.0.1:9`.
- Verify:
  - `PriceOracleService.getRate()` returns cached/fallback rates; XLM
    pricing in search results remains populated.
  - Rate-refresh job logs a warning, does not throw.
- Recovery: restore URL; `fetchExchangeRates()` repopulates the cache and
  invalidates flight-search cache only on a >10 bps move.

### 5. Stripe outage

- Fault: `STRIPE_SECRET_KEY=sk_test_invalid` (auth rejection) — do NOT point
  Stripe at a dead IP for webhook-covered flows; use credential failure.
- Verify:
  - Payment intent creation fails cleanly with a typed error; booking
    status moves to `failed`/`awaiting_payment` per
    `bookingOrchestrationService` — no orphaned `paid` state.
  - Webhook endpoint returns 400/401 for bad signatures (unchanged).
- Recovery: restore key; retry booking end-to-end to `confirmed`.

### 6. Soroban RPC outage

- Fault: `SOROBAN_RPC_URL=http://127.0.0.1:9`.
- Verify:
  - Booking submission enters retry path (`contractSubmitAttempts`,
    `lastError` populated); fee-bump logic unaffected structurally.
  - No duplicate on-chain submissions on recovery (idempotency keys /
    `sorobanTxHash` dedup).
- Recovery: restore URL; queued submissions confirm; booking reaches
    `confirmed`.

### 7. Postgres outage (full drill, schedule maintenance window)

- Fault: stop the Postgres container.
- Verify: API returns 503/500 on DB-backed routes, health endpoint reports
  unhealthy, no silent data loss; restart recovers without manual migration.

### 8. Notification providers (SendGrid/Twilio/Firebase)

- Fault: invalid API keys / unreachable SMTP relay.
- Verify: notification send failures are logged and queued/retried per
  channel config; core booking flow unaffected.

## Verification probes

```bash
# Liveness/readiness
curl -fsS "$API_URL/health" || curl -fsS "$API_URL/api/v1/health"

# Search still works (repository path, cache optional)
curl -fsS "$API_URL/api/v1/flights/search?origin=JFK&destination=LAX&date=2026-05-01&passengers=1&class=economy"

# Conversion uses fallback rates during exchange-API outage
curl -fsS "$API_URL/api/v1/flights/convert?amount=100&from=USD&to=EUR"

# Metrics (Prometheus)
curl -fsS "$API_URL/metrics" | grep -E "flight_search|cache|slo"
```

## Exit criteria

- Every scenario above executed at least once per quarter.
- No scenario produces unhandled exceptions, data corruption, or stuck
  booking states after recovery.
- Failures found become tickets; this runbook is updated with new
  dependencies as integrations are added.

## Exercise log

| Date | Scenario | Result | Notes |
|------|----------|--------|-------|
|      |          |        |       |

# Flight supplier onboarding and sandbox setup

This guide covers onboarding the flight supplier currently integrated with
Traqora (Amadeus), validating sandbox access, and preparing credentials for a
production deployment. It does not imply that every supplier or supplier
capability is available in V1. Provider credentials are optional: without
Amadeus credentials, flight search uses the local repository provider only.

## 1. Confirm the integration scope

The configured search chain is:

1. `offchain-repository` (local repository provider), tried first.
2. `amadeus` (Amadeus flight-offers API), included only when both
   `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are configured.

The first successful provider supplies results. Amadeus search and pricing are
integrated; do not assume that search credentials enable reservation, ticket
issuance, ancillary services, or other supplier operations. Check the relevant
contract and deployment configuration before advertising or enabling those
capabilities. See the [provider failover runbook](./FLIGHT_PROVIDER_FAILOVER_RUNBOOK.md)
for mapping behavior, error handling, monitoring, and runtime limits.

## 2. Obtain and store sandbox credentials

1. Create or identify an Amadeus developer application with access to the
   **test** API and obtain its client ID and client secret from the provider's
   approved developer portal.
2. Store credentials in a local, untracked environment file for development,
   or in the deployment's approved secret manager for CI and hosted
   environments. Never commit credentials, paste them into issue or chat
   threads, add them to screenshots, or place them in a client/mobile build.
3. Configure the backend environment:

   ```dotenv
   AMADEUS_CLIENT_ID=<sandbox-client-id>
   AMADEUS_CLIENT_SECRET=<sandbox-client-secret>
   AMADEUS_BASE_URL=https://test.api.amadeus.com
   ```

   Keep the test base URL explicit. Do not put production credentials in a
   local, CI, or pre-deployment smoke-test environment. Use the secret-handling
   and rotation controls in [Secrets Management](../security/secrets-management.md).
4. Confirm configuration is loaded only by the backend and that startup
   validation passes. Do not print environment variables or tokens when
   diagnosing setup.

The optional supplier controls and defaults are listed in the [environment
reference](../ENV_REFERENCE.md). Search requests have a 30-second default
deadline, up to two retries after the initial attempt, a per-process concurrent
limit of five, queue limit of 50, and start rate of ten requests per second.
These are application limits, not a supplier quota grant. With multiple
backend instances, the aggregate request rate can multiply; set the rate per
instance within the account's approved quota.

## 3. Verify sandbox access

Run the credential-safe smoke check from the repository root:

```bash
npm run smoke:providers --workspace=packages/backend
```

The check authenticates, searches for an offer 30 days ahead, and prices that
offer. It calls only the Amadeus test host, does not follow redirects, and
does not hold seats or create an order. Missing credentials cause a skip; a
skip is not evidence that supplier connectivity works. A configured check
must pass before promoting an environment that expects Amadeus search.

Expected outcomes and failure handling are documented in the [provider
sandbox smoke guide](./PROVIDER_SANDBOX_SMOKE.md). Authentication failures
usually indicate invalid, revoked, or mismatched credentials. Search or pricing
failures may reflect sandbox availability, unsupported sample criteria, or
provider limits; investigate the redacted error and supplier status without
logging secrets or access tokens.

## 4. Sandbox data and behavior

- Use provider sandbox responses for integration checks; they are not live
  inventory, guaranteed fares, or evidence that an itinerary can be ticketed.
- Search requires supported airport records. Amadeus mapping supports cabin,
  nonstop-only, maximum-price, and airline filters upstream; some other filters
  are applied after retrieval. Results are capped at 250 offers for local
  filtering, prices in non-USD currencies are dropped, and prices are reported
  per traveler. Check the failover runbook before interpreting search results.
- Supplier offer IDs are response-scoped. Traqora associates a returned offer
  with an opaque `offerRef`, currently expiring after 30 minutes. A stale,
  unknown, or repriced offer may fail booking validation; refresh search and
  have the traveler review any changed price.
- Local repository results can succeed before Amadeus is tried. A successful
  search alone therefore does not prove that Amadeus credentials or connectivity
  are healthy; use the provider smoke command for that check.
- Supplier outages, throttling, expired credentials, and queue saturation can
  result in failover or a supplier error. Interpret responses using
  [supplier error codes](../api/SUPPLIER_ERRORS.md); an empty or unavailable
  result is not a confirmed statement that no airline inventory exists.

## 5. Production readiness checklist

Before enabling Amadeus in production, the supplier owner and release owner
should record evidence for each item:

- [ ] The supplier account is approved for the intended production use and
      required commercial, privacy, and data-processing terms are complete.
- [ ] Production credentials are separate from sandbox credentials, stored in
      the production secret manager, accessible only to the backend runtime,
      and absent from source control and build artifacts.
- [ ] `AMADEUS_BASE_URL` is the approved production HTTPS endpoint. The
      pre-deployment provider smoke job is deliberately sandbox-only; do not
      point it at production or place production credentials in its secret
      inputs.
- [ ] Credential rotation and revocation ownership, escalation contacts, and
      recovery steps are documented. Rotate credentials immediately if
      exposure is suspected.
- [ ] `AMADEUS_MAX_REQUESTS_PER_SECOND` is sized against the supplier quota and
      number of backend instances. Concurrency, queue, retry, timeout, and
      deadline settings are reviewed for expected traffic.
- [ ] Provider errors, failover, latency, and rate limiting are monitored, and
      operators know the diagnosis steps in the [failover runbook](./FLIGHT_PROVIDER_FAILOVER_RUNBOOK.md).
- [ ] Deployment smoke checks pass with the intended configuration, and the
      release has the required launch and security approvals.
- [ ] Customer-facing documentation describes the actual enabled provider
      behavior and its limitations; sandbox success is not presented as
      production inventory or ticketing verification.

If any item is incomplete, keep Amadeus disabled in that production
environment. Local repository search may remain available if its own
deployment checks pass.

## 6. Adding another supplier

An additional provider is an engineering and release change, not a credentials-
only onboarding task. Implement the `OffchainFlightDataProvider` contract, add
the provider to the ordered search chain, define field and currency mapping,
timeouts, retry and rate-limit behavior, safe error handling, monitoring, and
credential storage. Add regression coverage for successful mapping, provider
failure, failover ordering, and exhausted-provider behavior. Update the
customer and operator documentation and complete privacy, security, and
production-readiness review before enabling it.

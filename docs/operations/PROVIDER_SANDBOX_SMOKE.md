# Provider sandbox smoke checks

Issues #916 and #1047. Before deployment promotion, Traqora runs a
credential-safe smoke check against each configured airline-provider sandbox.
The check authenticates, searches for one offer 30 days ahead, and looks that
offer up through the pricing endpoint. Secrets and access tokens are never
logged.

## No booking side effects

- Requests go only to `https://test.api.amadeus.com`. Any other base URL fails
  with `not_a_sandbox_url` before credentials are sent. Redirects are not
  followed.
- Only the token, flight-offers search and flight-offers pricing endpoints are
  called. Pricing re-quotes an offer; it does not hold seats or create an order.

## When it runs

- CD workflow job `provider-sandbox-smoke` in `.github/workflows/cd.yml` runs
  after environment selection and **before** Docker build / deploy.
- Local / CI unit tests mock HTTP and cover success, auth failure, and retry.

## Configuration

Uses existing Amadeus sandbox variables:

- `AMADEUS_CLIENT_ID`
- `AMADEUS_CLIENT_SECRET`
- `AMADEUS_BASE_URL` (defaults to `https://test.api.amadeus.com`)

The CD job needs **sandbox** values for these secrets. If they hold production
values, the job now fails instead of sending smoke traffic to production.

If credentials are unset, the provider is **skipped** and the job succeeds so
forks and local CD dry-runs are not blocked.

At startup, the Amadeus client ID and secret must either both be configured or
both be absent. A configured `AMADEUS_BASE_URL` must use HTTPS. The live
`GET /health/services` response includes a `flightSupplier` component with
`not_configured`, `healthy`, `authentication_failed`, `unreachable`, or
`unavailable` status plus separate `reachable` and `authenticated` booleans.
Supplier outages do not change the overall database/cache/Stellar
readiness status, and health responses never include credentials, tokens,
upstream URLs, or raw supplier error text.

## Failure cases

| Case | Result |
| --- | --- |
| Missing credentials | skipped, success |
| Base URL is not a known sandbox | fail, no request sent |
| Auth non-2xx or missing `access_token` | fail |
| Search non-2xx or without an offer | retry once, then fail |
| Offer lookup non-2xx or without a priced offer | retry once, then fail |
| Network error on search or lookup | retry once, then fail (secrets redacted) |

## Operator command

```bash
npm run smoke:providers --workspace=packages/backend
```

Exit code 0 on skip-or-pass, 1 on any failure.

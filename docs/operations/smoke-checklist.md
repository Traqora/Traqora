# Production Smoke Automation Checklist & Runbook

## Overview
This document describes the production smoke automation capability for Traqora (`runProdSmokeCheck`), providing operators and contributors with clear contract specifications, execution instructions, and failure-mode handling.

## Contract Specification

### Input (`SmokeCheckInput`)
- `targetUrl` (`string`, required): The HTTP(S) endpoint to probe (must start with `http` or `https`).
- `timeoutMs` (`number`, optional): Request timeout in milliseconds (defaults to `5000ms`).

### Output (`SmokeCheckResult`)
- `success` (`boolean`): True if the HTTP response status is within `200..=399`, false otherwise.
- `latencyMs` (`number`): The elapsed time in milliseconds for the request.
- `statusCode` (`number`, optional): The HTTP status code returned by the target, if reached.
- `errorDetails` (`string`, optional): Description of any error encountered (timeouts, invalid inputs, network failures, or HTTP status error messages).

## Operator Execution Instructions

1. **Pre-Deployment / Post-Deployment Check**:
   Run the backend test suite or integrate `runProdSmokeCheck` into deployment pipelines to verify live endpoint health.
2. **Configuration**:
   Ensure target URLs point to valid health check routes (e.g., `https://api.traqora.io/health`).
3. **Monitoring Logs**:
   Failed checks automatically emit structured error logs via the winston logger with target URL and failure details.

## Key Failure Modes

- **Invalid URL Input**: If `targetUrl` is missing or does not start with `http`, the function immediately returns `success: false` with an invalid input error description without triggering a network request.
- **Network Timeouts**: If a request exceeds `timeoutMs`, the error code (`ECONNABORTED` or `ETIMEDOUT`) is caught and reported as a timeout error with elapsed latency.
- **HTTP Error Statuses**: Non-2xx/3xx HTTP codes (such as `500 Internal Server Error` or `404 Not Found`) result in `success: false` and capture the received status code.

## V1 production read-only smoke

Run the V1 smoke against the deployed API after deployment and before release
sign-off. It checks dependency health, a real configured flight search, local
Stellar network configuration, and an authenticated read of an existing
booking. It sends only `GET` requests and does not create a booking, hold an
offer, submit a transaction, or initiate payment.

Provide these values through the deployment's approved secret and environment
injection mechanism; do not put bearer tokens in command history or logs:

| Variable | Purpose |
| --- | --- |
| `SMOKE_BASE_URL` | Deployed API origin, HTTPS only, without credentials or path/query. |
| `SMOKE_ACCESS_TOKEN` | Short-lived bearer token authorized to read the selected booking. |
| `SMOKE_BOOKING_ID` | ID of a pre-existing booking readable by that token. The check never creates one. |
| `SMOKE_SEARCH_ORIGIN`, `SMOKE_SEARCH_DESTINATION` | Different three-letter airport codes. |
| `SMOKE_SEARCH_DATE` | Valid `YYYY-MM-DD` departure date with searchable inventory. |
| `STELLAR_NETWORK`, `STELLAR_NETWORK_PASSPHRASE` | Backend network and optional explicit passphrase. |
| `HORIZON_URL`, `SOROBAN_RPC_URL` | Backend Stellar endpoints for the selected network. |
| `CONTRACTS_NETWORK` and `*_CONTRACT_ID` | Network binding and deployed contract IDs. All seven V1 contract IDs are required by this check. |
| `SMOKE_TIMEOUT_MS` | Optional per-request timeout; defaults to 10,000 ms. |

Run from the repository root:

```bash
npm exec --workspace=packages/backend -- ts-node --transpile-only --project tsconfig.json scripts/run-v1-production-smoke.ts
```

The command prints one PASS/FAIL line per check and exits nonzero if any check
fails. Health requires database, Redis, and Stellar to report healthy; search
must return HTTP 200 with a data array; booking read must return the requested
booking ID. Network configuration must match the selected Stellar network,
endpoints, passphrase, contract binding, and valid contract IDs. Use a
non-production deployment for routine rehearsal. A successful smoke check is
not a substitute for release approval, customer authorization, or a live
booking/payment test.

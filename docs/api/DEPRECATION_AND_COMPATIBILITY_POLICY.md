# API Deprecation and Compatibility Policy

Defines version support windows, deprecation notice periods, compatibility rules, and removal criteria for Traqora public HTTP APIs (`/api/v1/*`).

---

## 1. Version Support Lifecycle

- **Path Versioning:** Public HTTP endpoints use major version prefixes (`/api/v1/...`).
- **Support States:**
  - `active`: Current supported version receiving features, security patches, and bug fixes.
  - `deprecated`: Scheduled for retirement; remains operational with deprecation headers until `Sunset`, receiving security and critical bug fixes only.
  - `sunset`: Endpoint or version removed; returns `410 Gone` or `404 Not Found`.
- **Support Guarantee:** Each major API version (`v1`) is supported for at least **6 months** after a successor major version (`v2`) becomes generally available.

---

## 2. Deprecation Notice Period & Headers

- **Minimum Notice:** Public endpoints or breaking field removals require at least **90 days** advance notice prior to removal.
- **HTTP Headers:** Deprecated endpoints emit standard HTTP metadata:
  - `Deprecation: true` (or `@<unix-timestamp>`)
  - `Sunset: <RFC 7231 HTTP-date>`
  - `Link: <https://docs.traqora.io/api/migrations>; rel="deprecation"`
- **Communication:** Deprecations are published in `CHANGELOG.md`, `docs/api/README.md`, and the OpenAPI specification (`packages/backend/src/api/openapi/generator.ts`).

---

## 3. Backward-Compatibility Rules

- **Non-Breaking (Allowed within `v1`):**
  - Adding new endpoints
  - Adding optional request fields
  - Adding new response object properties or enum values clients are documented to ignore
- **Breaking (Requires new major version or 90-day deprecation window):**
  - Removing or renaming endpoints or response fields
  - Making previously optional request fields mandatory
  - Narrowing field types, changing HTTP status codes for existing errors, or altering auth semantics

---

## 4. Compatibility Verification & Removal Criteria

- **Automated Compatibility Checks:**
  - `packages/backend/tests/api/openapi.snapshot.test.ts`
  - `packages/backend/tests/api/v1-journey-contract.test.ts`
  - `packages/backend/tests/e2e/v1-booking-happy-path.test.ts`
- **Removal Criteria:** An endpoint or field may be removed only after:
  1. The 90-day deprecation notice window and `Sunset` date have elapsed.
  2. Successor endpoints are documented and passing contract tests.
  3. Traffic metrics confirm active callers have migrated (or exception approval is recorded by API owners).

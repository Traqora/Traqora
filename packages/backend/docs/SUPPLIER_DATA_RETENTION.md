# Supplier Data Retention Policy

This document defines how long each class of supplier-derived data is retained
in Traqora, where it is stored, and what enforces the limit. The enforceable
constants live in `src/services/supplier/supplierDataRetention.ts`; keep this
document and that module in sync.

## Data classes

| Data class | Store | Retention | Enforcement |
| --- | --- | --- | --- |
| Supplier offers (`supplier_offers`, incl. `rawOffer` payload) | Postgres | 30 minutes when unreferenced; lifetime of the booking when a booking references the offer | Hourly purge cron `17 * * * *` → `SupplierOfferCleanupJob` → `SupplierOfferStore.purgeExpired()` |
| Flight search response cache | Redis / in-memory fallback | 300 seconds | TTL expiry in `SearchCache` |
| Provider auth tokens (e.g. Amadeus OAuth) | In-memory token cache | Process lifetime; never persisted | Process lifecycle |
| Provider rate-limit counters | In-memory sliding windows | Process lifetime | Process lifecycle |
| User search history / saved searches | Postgres (`search_history_entries`, `saved_searches`) | Until the user deletes them or exercises GDPR export/erasure | User-facing delete/export endpoints |

## Rules

1. **Offer payloads carry no PII.** `supplier_offers` stores itinerary,
   pricing and the unmodified supplier payload only — no passenger names,
   documents or contact details. Passenger data lives exclusively in
   bookings and is covered by the booking retention rules.
2. **Expiry is enforced, not advisory.** Unreferenced offers older than
   `SUPPLIER_OFFER_TTL_MS` (30 min) are deleted every hour. Offers still
   referenced by a `bookings.supplierOfferId` row are exempt — repricing and
   dispute evidence may need them — and are removed only when the booking
   reference is gone.
3. **Caches are short-lived by construction.** Search results expire after
   300 s; credential and rate-limit state never touches disk.
4. **User search memory is user data.** History and saved searches persist
   until the user deletes them; they are included in the GDPR data export.

## Review

- Review this policy whenever a new supplier integration, data store or
  scheduled job is added.
- The purge job logs the number of deleted rows; a sustained zero with growing
  table size indicates the job is not running.

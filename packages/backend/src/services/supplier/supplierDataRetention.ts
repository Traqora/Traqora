/**
 * Supplier data retention rules.
 *
 * Single source of truth for how long each class of supplier-derived data is
 * kept and where enforcement lives. The normative description — including
 * data classes, rationale and review cadence — is documented in
 * `docs/SUPPLIER_DATA_RETENTION.md`; keep the two in sync.
 */

import { SUPPLIER_OFFER_TTL_MS } from '../supplierOfferStore';

export interface SupplierDataRetentionRule {
  /** Data class identifier, stable for metrics and audit references. */
  readonly dataClass: string;
  /** Where the data lives. */
  readonly store: string;
  /** How long the data may be retained. */
  readonly retention: string;
  /** Mechanism that enforces the rule. */
  readonly enforcement: string;
}

/** Offer payloads are bookable for 30 minutes, then purged hourly. */
export const SUPPLIER_OFFER_RETENTION_TTL_MS = SUPPLIER_OFFER_TTL_MS;

/** Cron schedule (UTC) of the supplier-offer purge job. */
export const SUPPLIER_OFFER_PURGE_CRON = '17 * * * *';

/**
 * Offers referenced by a booking are exempt from expiry-based purge while the
 * booking exists — repricing and dispute evidence may need them. They are
 * deleted only once the booking reference is gone.
 */
export const BOOKING_REFERENCED_OFFER_RETENTION = 'booking lifetime';

/** Search response cache: short-lived, keyed by normalized query. */
export const SEARCH_CACHE_TTL_SECONDS = 300;

/** Provider credential caches (e.g. Amadeus OAuth token) live in memory only. */
export const PROVIDER_CREDENTIAL_CACHE_RETENTION = 'process lifetime';

/** In-memory provider rate-limit counters; reset on restart. */
export const PROVIDER_RATE_LIMIT_COUNTER_RETENTION = 'process lifetime';

/**
 * User search history and saved searches are user data, not supplier data:
 * retained until the user deletes them or exercises GDPR export/erasure.
 */
export const USER_SEARCH_MEMORY_RETENTION = 'until user deletion';

export const SUPPLIER_DATA_RETENTION_RULES: readonly SupplierDataRetentionRule[] = [
  {
    dataClass: 'supplier_offers (incl. rawOffer payload)',
    store: 'postgres:supplier_offers',
    retention: `${SUPPLIER_OFFER_RETENTION_TTL_MS / 60000} minutes unreferenced; booking lifetime when referenced`,
    enforcement: `hourly purge job (${SUPPLIER_OFFER_PURGE_CRON}) via SupplierOfferStore.purgeExpired()`,
  },
  {
    dataClass: 'flight search response cache',
    store: 'redis/memory search cache',
    retention: `${SEARCH_CACHE_TTL_SECONDS} seconds`,
    enforcement: 'TTL expiry in SearchCache',
  },
  {
    dataClass: 'provider auth tokens',
    store: 'in-memory token cache',
    retention: PROVIDER_CREDENTIAL_CACHE_RETENTION,
    enforcement: 'process lifecycle; never persisted',
  },
  {
    dataClass: 'provider rate-limit counters',
    store: 'in-memory sliding windows',
    retention: PROVIDER_RATE_LIMIT_COUNTER_RETENTION,
    enforcement: 'process lifecycle',
  },
  {
    dataClass: 'user search history / saved searches',
    store: 'postgres:search_history_entries, saved_searches',
    retention: USER_SEARCH_MEMORY_RETENTION,
    enforcement: 'user-facing delete/export endpoints (GDPR)',
  },
];

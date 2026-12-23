# Cross-Border Traveler Data Residency Obligations

Inventory of Traqora services and third-party providers that process traveler data, their processing/storage regions, and cross-border transfer obligations across launch and expansion markets.

---

## 1. Service & Provider Data Location Inventory

| Service / Provider | Data Processed | Storage / Processing Region | Safeguards & Controls | Retention Reference |
| --- | --- | --- | --- | --- |
| **PostgreSQL / TypeORM (`packages/backend`)** | Passenger PII (`Passenger`, `TravelDocument`), encrypted supplier booking references, `Booking`, `AuditLog` | Primary cloud region (EU/US configurable per deployment) | AES-256-GCM field encryption for sensitive travel documents and supplier references; TLS in transit | `docs/privacy/TRAVELER_DATA_RETENTION.md` |
| **Redis Cache & Rate Limiter** | Ephemeral search cache, idempotency locks, rate-limit counters | Same region as backend API | No persistent passenger PII; TTL-bounded keys | `docs/privacy/CHECKOUT_PRIVACY.md` |
| **Amadeus / Flight Suppliers** | Search queries (non-PII), booking PNR & passenger fulfillment details | EU (Germany / Amadeus Data Center) & airline host regions | Minimal fulfillment payload only; Standard Contractual Clauses (SCCs) where cross-border transfer applies | `packages/backend/docs/SUPPLIER_DATA_RETENTION.md` |
| **Stripe (Payment Intents & Webhooks)** | Payment intent IDs, billing/card settlement metadata | US / EU regional processing | PCI-DSS Level 1 processor; cardholder PAN never stored on Traqora servers | `docs/privacy/CHECKOUT_PRIVACY.md` |
| **SendGrid & Twilio** | Traveler email/phone for transactional booking and flight alerts | US / EU regional endpoints | TLS in transit; transactional notifications only (no marketing tracking) | `docs/privacy/TRAVELER_DATA_RETENTION.md` |
| **Sentry Error Tracking** | Sanitized error telemetry (`scrubEvent`) | US / EU Sentry ingest | PII scrubbing enabled before event emission | `packages/backend/src/services/errorTracking.ts` |
| **Stellar / Soroban Public Ledger** | Cryptographic hashes, escrow pointers, contract IDs, transaction hashes | Globally replicated public validator network | **Zero unencrypted PII** stored on-chain | `docs/privacy/CHECKOUT_PRIVACY.md` |

---

## 2. Launch & Expansion Market Residency Constraints

| Market / Regime | Classification | Transfer & Residency Rules | Operational Controls Required |
| --- | --- | --- | --- |
| **EU / EEA (GDPR Chapter V)** | Launch market | Cross-border transfers outside EEA require adequacy decision or EU SCCs + Transfer Impact Assessment | Pin primary PII DB in EEA (`eu-central-1` / equivalent) or enforce executed SCCs with Amadeus/Stripe/SendGrid; honor erasure & export within 30 days (`GDPR_COMPLIANCE.md`) |
| **United Kingdom (UK GDPR / IDTA)** | Launch market | Transfers outside UK require UK adequacy or UK Addendum / IDTA | Maintain UK Addendum alongside EU SCCs for US/non-adequate processors |
| **United States (Federal / State Privacy e.g. CCPA/CPRA)** | Launch market | No strict data localization mandate; strict disclosure, deletion, and opt-out rights | Provide privacy notice at checkout (`CHECKOUT_PRIVACY.md`); exclude unrelated personal data |
| **Nigeria (NDPA 2023)** | Expansion market | Cross-border transfer permitted with adequacy, approved contractual safeguards, or explicit traveler consent for flight fulfillment | Document transfer basis in checkout notice; retain encrypted PII only for fulfillment/statutory audit windows |
| **Canada (PIPEDA)** | Expansion market | Cross-border processing allowed with comparable protection and transparent notice | Disclose foreign processor storage in privacy policy; enforce encryption at rest |
| **Singapore (PDPA)** | Expansion market | Cross-border transfers require legally enforceable comparable protection obligations | Bind sub-processors via DPAs/SCC-equivalent clauses |

---

## 3. Operational Verification Checklist

1. Confirm no unencrypted PII is written to Soroban transactions or public analytics events.
2. Verify `TRAVELER_DATA_RETENTION.md` purge/anonymization jobs run against `Passenger` and `TravelDocument` tables on schedule.
3. Maintain signed DPAs and SCCs / UK Addenda for every active external supplier and payment/notification provider prior to opening a new market.

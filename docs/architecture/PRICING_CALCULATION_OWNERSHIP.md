# Pricing Calculation Ownership

Authoritative specification of which service owns each price component across Traqora's search, checkout, booking, and wallet-signing surfaces, and how pricing discrepancies are investigated and resolved.

Booking lifecycle and non-price field ownership are documented separately in
[V1 Booking Data Sources of Truth](./BOOKING_DATA_SOURCE_OF_TRUTH.md).

---

## 1. Price Component Ownership Matrix

| Component | Authoritative Owner | Source of Truth / Persistence | Implementation | Unit & Rounding Rules |
| --- | --- | --- | --- | --- |
| **Supplier offer price & currency** | Flight Search / Supplier Offer Ingestion | `SupplierOffer` (`priceCents`, `currency`, `providerOfferId`, `expiresAt`) | `packages/backend/src/services/supplierOfferStore.ts` | Stored as integer minor units (`priceCents = Math.round(flight.price * 100)`); opaque `offerRef` prevents client price injection. |
| **Catalog flight price & seat inventory** | Backend Flight Catalog / Booking Orchestration | `Flight` entity (`priceCents`, `seatsAvailable`) | `packages/backend/src/services/bookingOrchestrationService.ts` | Integer cents (`priceCents`); decremented atomically on reservation. |
| **Provider reprice delta & confirmation gate** | Backend Itinerary Repricing Service | `SnapshotReprice` (`acceptedCents`, `confirmedCents`, `deltaCents`, `travelerAccepted`) | `packages/backend/src/services/itineraryRepricing.ts`, `packages/backend/src/services/bookingOrchestrationService.ts` | Compares `offer.priceCents` vs `flight.priceCents` before seat lock or payment capture; mismatches return `409 Conflict` (`provider_reprice_requires_confirmation`) until `repriceAccepted: true`. |
| **Ancillaries (baggage, seats, carbon offset)** | Backend Ancillary / Baggage / Carbon Services | Service calculators & booking add-ons | `packages/backend/src/services/ancillaryService.ts`, `packages/backend/src/services/baggageService.ts`, `packages/backend/src/services/carbonOffsetService.ts` | Integer USD cents; validated server-side before commitment. |
| **Display fare breakdown & tax estimate** | Frontend Pricing Breakdown Helper *(display-only)* | Ephemeral UI breakdown (`unitBaseFare`, `baseFare`, `lines`, `subtotal`, `taxes`, `total`) | `packages/client/lib/pricing/fare-breakdown.ts` | Pure integer minor-unit math (`toMinor = Math.round(usd * rate * factor)`) rounded line-by-line so rendered lines sum exactly to `total`. **Never** authoritative for server commitment. |
| **Wallet payment asset conversion & network fee** | Frontend Wallet Transaction Summary *(pre-sign display)* | Unsigned Soroban XDR + RPC simulation + conversion quote (`asset`, `amount`, `exchangeRate`, `exchangeRateTimestamp`, `estimatedFeeStroops`) | `packages/client/lib/wallet-transaction.ts`, `packages/client/components/booking/soroban-approval-summary.tsx` | Network fee derived from XDR fee and simulation `minResourceFee` in stroops (`1 XLM = 10,000,000 stroops`). Malformed conversion quotes fail closed (`TransactionSummaryError`). |
| **Committed booking total & on-chain escrow** | Backend Booking Orchestrator + Soroban Booking Contract | `Booking.amountCents`, `Booking.itinerarySnapshot`, on-chain `create_booking` amount | `packages/backend/src/db/entities/Booking.ts`, `packages/backend/src/services/itinerarySnapshot.ts`, `packages/backend/src/services/soroban.ts` | Immutable `itinerarySnapshot` freezes the purchased route, `amountCents`, `supplierOfferId`, and `reprice` record at booking creation; Soroban receives `BigInt(flight.priceCents)`. |

---

## 2. Non-Negotiable Ownership Invariants

1. **Client prices are never trusted:** `POST /api/v1/bookings` never accepts client-supplied prices or raw supplier offer IDs; pricing is always loaded from `SupplierOfferStore` (`offerRef`) and `Flight` on the server.
2. **Line-by-line display rounding stays in the client:** `computeFareBreakdown` (`packages/client/lib/pricing/fare-breakdown.ts`) exists solely so UI line items add up visually in the traveler's display currency without one-cent drift.
3. **Reprice deltas block commitment before capture:** Any discrepancy between `offer.priceCents` and `flight.priceCents` halts before seat reservation/payment capture (`provider_reprice_requires_confirmation`) unless `repriceAccepted === true`.
4. **Immutable audit snapshot:** Once committed, `Booking.amountCents` and `Booking.itinerarySnapshot` survive subsequent catalog price updates or supplier offer TTL expiration.

---

## 3. Discrepancy Investigation Runbook

When a traveler, operator, or reconciliation job reports a difference between quoted, displayed, charged, or on-chain amounts:

1. **Collect correlation identifiers:**
   - Obtain `booking.id`, `idempotencyKey`, `requestId` (from API error/response headers), `supplierOfferId`, and `sorobanTxHash`.
2. **Compare the frozen booking snapshot against the supplier offer:**
   - Inspect `Booking.amountCents` and `Booking.itinerarySnapshot` (`flight.priceCents`, `offer.priceCents`, `offer.currency`, `reprice`).
   - If `itinerarySnapshot.reprice` is non-null with `travelerAccepted: true`, the difference between `acceptedCents` and `confirmedCents` was an authorized provider reprice.
   - If `SupplierOffer` is still retained, compare `SupplierOffer.priceCents` and `SupplierOffer.rawOffer` against `Booking.amountCents`.
3. **Check display currency / wallet asset conversion:**
   - If the traveler reports a mismatch between USD checkout total and wallet prompt amount, inspect the FX `rates` map used by `computeFareBreakdown` (`packages/client/lib/pricing/fare-breakdown.ts`) and the `paymentConversion` payload (`asset`, `amount`, `exchangeRate`, `exchangeRateTimestamp`) passed to `buildWalletTransactionSummary` (`packages/client/lib/wallet-transaction.ts`).
   - Verify `exchangeRateTimestamp` was not stale relative to offer expiry (`SupplierOffer.expiresAt`).
4. **Check on-chain settlement & network fee:**
   - Query Soroban transaction details via `sorobanTxHash` (`GET /api/v1/bookings/:id/transaction-status`) and verify contract event amounts (`contracts/BOOKING_EVENT_SCHEMA.md`) match `Booking.amountCents` (excluding Stellar network resource fees, which are paid in XLM to validators and do not change booking `amountCents`).
5. **Search structured backend logs & remediate:**
   - Filter backend logs by `requestId`, `bookingId`, and `supplierOfferId` for `reprice`, `OFFER_EXPIRED`, or `Booking creation failed`.
   - If an unauthorized overcharge or mispriced capture is confirmed, trigger operator reconciliation/refund via `POST /api/v1/bookings/:id/cancel` or the refund flow (`packages/backend/src/services/refundService.ts`) and record an incident entry referencing `booking.id`.

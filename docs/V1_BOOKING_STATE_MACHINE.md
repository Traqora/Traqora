# V1 Booking State Machine (Draft)

This is the product-level state contract for the booking journey. The enum is
defined by `BookingStatus` in `packages/backend/src/db/entities/Booking.ts`.
Only verified events may advance a booking; repeating a successful request or
poll must be idempotent.

## States

| State | Meaning | Normal v1 use / terminal behavior |
| --- | --- | --- |
| `created` | Legacy/pre-checkout record. | Not the entry state for validated-offer v1 creation. Retained for old data and controlled operations. |
| `awaiting_payment` | Validated offer and passenger data accepted; payment has not been confirmed. | Normal v1 offer-booking entry state. Cancellable only if fare rules allow it. |
| `payment_processing` | Payment outcome is being resolved. | Compatibility/transitional state; the current primary offer flow does not independently write it. Treat provider uncertainty as pending, not failed. |
| `paid` | Payment provider has verified payment success. | May proceed to on-chain submission; still cancellable under fare policy. |
| `onchain_pending` | On-chain submission/confirmation outcome is pending. | Poll/retry the existing transaction; do not create a second booking. |
| `onchain_submitted` | Transaction hash recorded and awaiting definitive ledger outcome. | Poll the recorded hash; may become `confirmed` or `failed`. |
| `confirmed` | Booking transaction is confirmed on-chain. | Successful settled state, but not terminal for cancellation; eligible fare cancellation may become `refunded`. |
| `failed` | Definitive transaction or booking failure. | Terminal to traveler actions. Operations may retry confirmation only when evidence shows that recovery is safe. |
| `refunded` | Cancellation/refund completed. | Terminal and idempotent; repeated cancel requests do not issue another refund. |
| `refund_rejected` | Refund request was denied. | Terminal to self-service cancellation; dispute/escalation is outside this transition. |
| `cancelled`, `CANCELED` | Historical/legacy cancellation spellings. | Read compatibility only; new v1 self-service cancellation records `refunded` when eligible. |

## Transitions and Actors

| From | To | Actor and trigger | Guard / failure behavior |
| --- | --- | --- | --- |
| Search result | `awaiting_payment` | Traveler via validated-offer create | Valid JWT, wallet-owned offer, unexpired offer, seat availability, idempotency key. Stale offer, sold out, invalid passenger data, or unaccepted reprice is rejected without a booking. |
| `awaiting_payment` | `paid` | Payment provider webhook (`payment_intent.succeeded`) | Valid webhook signature and matching payment intent; unsigned or unmatched events do not advance a booking. |
| `paid` | `onchain_pending` | Traveler submits signed XDR through the booking API | Booking must be owned by the authenticated wallet; payment must be verified; offer must remain active where applicable. |
| `onchain_pending` | `onchain_submitted` | Backend after network accepts submission | Persist the transaction hash. A timeout leaves the outcome pending/unknown. |
| `onchain_submitted` | `confirmed` | Soroban poller or authenticated status poll observing success | Persist once; repeated polls are no-ops. |
| `onchain_submitted` | `failed` | Soroban poller observing definitive failure | Persist the failure reason once; transport errors and `not_found` remain pending. |
| Cancellable state (`created`, `awaiting_payment`, `payment_processing`, `paid`, `onchain_pending`, `onchain_submitted`, `confirmed`) | `refunded` | Traveler self-service cancellation through fare policy | Only when refund eligibility allows it. Ineligible fare leaves the state unchanged. `failed` and `refund_rejected` return conflict. |
| `refunded` | `refunded` | Traveler repeats cancellation | Idempotent success; no second state change or refund. |
| `failed` | `onchain_pending` | Operations administrator using `retry_confirmation` | Requires verified chain/payment evidence, an audit reason, and idempotency key; reuses the same booking. |
| Eligible operational state | `failed` | Operations administrator using `mark_failed` | Requires evidence of a terminal failure, an audit reason, and idempotency key. Does not itself issue a refund or cancel supplier inventory. |
| Any state | Manual correction | Administrator/super administrator only | Not a traveler transition. Must be exceptional, evidence-based, reasoned, and audited; support cannot perform it. |

`payment_processing` and the legacy cancellation spellings remain in the data
contract for compatibility. They are not emitted by the primary v1 validated
offer path; do not add new producers without a product decision and matching
tests.

## Failure Outcomes

- Search failure or no results: no booking exists; traveler may retry search.
- Offer expired/reprice changed/seat sold out: reject create or submit; traveler
  refreshes the offer and explicitly accepts any new price.
- Payment callback absent or payment timeout: retain the pending payment state;
  do not infer payment success or create a duplicate charge.
- Chain status pending/not found or RPC unavailable: retain the current pending
  state and poll the same transaction hash.
- Definitive chain failure: mark `failed`; traveler sees failure, operations may
  use the recovery policy when safe.
- Non-refundable cancellation: return `success: false` and the fare breakdown;
  preserve the original booking state.
- Refund rejection: keep `refund_rejected`; route disputes through the defined
  escalation process, not repeated cancellation.

## References

- [V1 booking API contract](api/V1_BOOKING_API_CONTRACT.md)
- [Booking lifecycle recovery runbook](operations/BOOKING_LIFECYCLE_RECOVERY.md)
- `packages/backend/src/services/__tests__/bookingCancelPolicy.test.ts`
- `packages/backend/src/services/__tests__/bookingConfirmRetry.test.ts`
- `packages/backend/tests/bookings.integration.test.ts`
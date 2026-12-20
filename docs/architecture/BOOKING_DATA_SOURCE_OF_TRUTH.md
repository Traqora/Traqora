# V1 Booking Data Sources of Truth

This document defines which existing system is authoritative for each V1
booking fact and how to handle disagreement. It does not add a supplier booking
integration or new booking states. The [minimum on-chain record](./MINIMUM_ONCHAIN_BOOKING_RECORD.md)
and [pricing ownership matrix](./PRICING_CALCULATION_OWNERSHIP.md) remain the
field-level references for ledger data and prices.

## Authority by data domain

| Data | Authority | What the other systems represent |
| --- | --- | --- |
| Live offer, schedule, availability and supplier fare | Configured flight supplier for the offer it returned, only while that offer remains valid | The backend catalog and client search result are query/display projections. A `SupplierOffer` is the server-side snapshot used for checkout; it does not guarantee inventory after expiry. |
| Chosen offer and accepted booking facts | Backend booking record and immutable `itinerarySnapshot`, including the accepted amount and repricing decision | Client state is presentation only. Later catalog changes or offer expiry do not rewrite the purchased snapshot. |
| Passenger identity and contact information | Restricted backend passenger record | It is not stored in the Soroban booking record or emitted as a metric label. Supplier fulfillment receives only the data required by an enabled operation. |
| Application booking lifecycle | Backend `Booking` record, updated through the existing booking workflow | API responses and client views are projections of that record. A local `confirmed` label alone is not proof of on-chain settlement or an airline ticket. |
| Stellar payment, escrow and contract lifecycle | Soroban ledger transaction and verified contract events | Backend transaction hashes, indexed events and booking status are records/projections used for lookup and reconciliation. The contract is authoritative for on-chain settlement facts. |
| Card payment or refund | Stripe payment intent/refund status and verified webhook/provider response, only when that rail is configured | Backend state is the application projection and audit trail. A webhook or booking label must not be treated as settled until signature, amount, destination and provider status are verified. |
| Airline reservation, PNR and issued ticket | Airline or booking supplier record, only when a V1 supplier booking operation exists and returns a verified reference | V1's Amadeus integration is search-only; it does not create, hold, ticket, change or cancel airline bookings. Do not claim a supplier-confirmed reservation or ticket based on a Traqora booking record. |

## Conflict resolution

- **Offer expired or repriced:** stop checkout on an expired reference and require
  a fresh search. If the confirmed price differs, use the existing server-side
  reprice gate and require traveler acceptance before commitment.
- **Supplier and catalog disagree:** trust the supplier for its current offer;
  do not silently overwrite a chosen or committed booking snapshot. Refresh the
  offer, or fail closed if the provider cannot validate it.
- **Backend and Stellar disagree:** treat verified ledger events as the source
  for contract/escrow facts. Keep the application state under review, preserve
  both records, and use the audited reconciliation workflow; do not make a
  second payment or booking to “repair” the mismatch.
- **Backend and payment provider disagree:** verify the original intent/refund
  and webhook before changing the projection. Keep the outcome pending or under
  review while the provider result is unknown; do not report a charge/refund as
  complete based on a request acknowledgement.
- **Passenger or itinerary details disagree:** do not mutate a committed
  snapshot to match a later supplier response. Escalate through the existing
  support and booking reconciliation procedures, with reads and changes
  audited.

Record the booking ID, sanitized request/correlation ID, provider or transaction
reference, observed values, decision, actor, and timestamp. Never place
passenger PII, credentials, or raw supplier payloads in logs or metric labels.
See [booking failure runbooks](../operations/BOOKING_FAILURE_RUNBOOKS.md),
[payment reconciliation](../operations/payment-reconciliation.md), and
[support escalation](../operations/TRAVELER_SUPPORT_ESCALATION.md).
# V1 Product Scope (Draft)

This document defines the supported traveler journey and the permissions needed
to operate it. The booking state transitions are detailed in
[V1_BOOKING_STATE_MACHINE.md](V1_BOOKING_STATE_MACHINE.md); the request and
response contract is in [V1_BOOKING_API_CONTRACT.md](api/V1_BOOKING_API_CONTRACT.md).

## Included in V1

- Search currently supported flight inventory and select a live, server-stored
  supplier offer.
- Create a booking for an authenticated wallet account, submit passenger and
  payment details, and require explicit acceptance if the provider reprices.
- Submit the booking to the configured payment and Soroban flows, retrieve the
  booking outcome, and retry confirmation when the chain outcome is pending.
- Let the authenticated traveler request cancellation; apply fare eligibility
  and refund policy without turning an ineligible cancellation into a refund.
- Give support and operations narrowly scoped, auditable access for case
  investigation and documented recovery.

V1 does not promise that a search result is a held seat or a confirmed ticket.
Supplier, payment-provider, and ledger outcomes are distinct and must be
reconciled independently.

## Roles

| Role | Responsibilities | Permissions and limits |
| --- | --- | --- |
| Traveler | Search, choose an offer, submit passenger details, pay, follow confirmation, and request self-service cancellation. | Authenticated by control of one Stellar wallet. Create and access only bookings owned by that wallet; no cross-account lookup, supplier configuration, or manual status changes. |
| Support (`support`) | Investigate a traveler-reported issue and explain the recorded outcome. | Read only the minimum booking metadata needed for a case; provide a case/ticket reason; every access is audited. Cannot change booking state, issue a refund, or override payment/ledger outcomes. |
| Operations administrator (`admin`) | Reconcile supplier, payment, and chain outcomes; execute a documented recovery action when evidence supports it. | Use the closed recovery actions in the operations runbook, with a reason and idempotency key. No arbitrary state changes as part of the traveler journey. |
| Super administrator (`super_admin`) | Maintain privileged system and access configuration and handle escalations. | Break-glass access only, reviewed and audited. Not a routine booking actor. |
| Automated systems | Supplier provides offers; payment webhook reports payment; chain indexer/poller reports transaction outcome. | Each system may advance only the state associated with its verified event. A supplier response cannot confirm payment or an on-chain booking. |

The role names match `AdminRole` in the backend. The support rule is an explicit
v1 authorization requirement: support may not perform status mutations.

## Supported Traveler Journey

1. Search a route and select a current offer. No-results and supplier-unavailable
   states are recoverable; retrying search does not create a booking.
2. Submit the selected offer and passenger details with an idempotency key. The
   backend checks offer ownership, expiry, availability, and price. A stale offer
   or sold-out flight is rejected; a changed price requires explicit acceptance.
3. Complete payment. Until the verified payment callback succeeds, the booking
   remains unpaid and must not be submitted on-chain as paid.
4. Submit the signed booking transaction. The booking enters a pending/submitted
   state while the network resolves it. A timeout is an unknown outcome, not a
   failure; poll the existing transaction rather than creating another booking.
5. On a confirmed chain result, show the confirmed booking. A definitive chain
   failure is shown as failed and does not masquerade as confirmation.
6. From the booking detail, request cancellation. Fare rules determine whether a
   refund is eligible. An eligible refund is idempotent; an ineligible request
   leaves the booking unchanged and returns the refund explanation.

## Explicit V1 Exclusions

Governance voting, loyalty and rewards, referrals, insurance products,
corporate travel, AI travel assistance, unrelated contract products, multi-wallet
account linking, and booking/ticket changes through the flight supplier are
outside the v1 traveler booking journey. Existing repository code or contracts
for those areas do not make them supported v1 purchase capabilities.
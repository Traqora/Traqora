# Traqora V1 release notes and known limitations

**Release status:** Not approved for production launch. The current [V1 launch
readiness record](./LAUNCH_READINESS.md) requires sign-off, and the [security
and privacy release review](./security/V1_RELEASE_REVIEW.md) records a NO-GO
decision with open blockers. These notes describe the documented V1 product
scope; they are not a launch announcement or a claim that every deployment is
ready.

## What V1 is intended to support

- Traveler account authentication and wallet connection.
- Flight search and offer selection from the providers configured for the
  deployment. Results depend on provider availability and current inventory.
- Creating and viewing a booking through the versioned booking API, with
  request validation and idempotency support.
- Booking payment and status tracking through the configured payment and
  booking flow. The exact payment methods and assets available are deployment
  specific; see [V1 payment method and unsupported cases](./operations/V1_PAYMENT_METHOD.md)
  and confirm the active configuration before taking payment.
- Traveler cancellation and refund requests where the booking state and
  applicable policy allow them. A request is not a guarantee of a refund or a
  particular processing time.
- Booking confirmation and transaction status reporting, with operator
  procedures for unresolved or delayed outcomes.
- Clear identification of separately ticketed self-transfer itineraries and
  their connection risks, where the relevant itinerary data is available.

The authoritative API behavior is documented in the [V1 Booking API
Contract](./api/V1_BOOKING_API_CONTRACT.md). Operators must use the deployment
and smoke-check procedures in the [V1 Operator Deployment Runbook](./operations/V1_DEPLOYMENT_RUNBOOK.md)
before enabling a release.

Draft product decisions for the pilot are tracked in [launch markets](./operations/V1_LAUNCH_MARKETS.md),
[payment and refund policy](./operations/V1_PAYMENT_METHOD.md), and [service-level
objectives](./operations/V1_SERVICE_LEVEL_OBJECTIVES.md). The repeatable
[acceptance walkthroughs](./operations/V1_ACCEPTANCE_WALKTHROUGHS.md) are for
approved non-production environments. These records do not override the launch
readiness or security review decisions.

## Customer-facing limitations

- Search results are limited to inventory returned by configured providers;
  availability and prices can change before booking is completed.
- A booking request can be rejected if an offer expires, inventory sells out,
  or the provider reprices it. Review and accept a changed price when prompted.
- Payment is not universally available across cards, currencies, tokens, or
  networks. V1 does not support offline or cash-on-delivery payment, split
  tender, cross-chain bridged tokens, or unverified custom tokens. Check the
  payment-method documentation and the active deployment before checkout.
- Cancellation eligibility, refund amount, and processing depend on the
  applicable policy and booking state. Separate tickets are separate
  contracts; cancelling or changing one does not automatically change the
  other.
- Self-transfer connections are not protected connections. Travelers may need
  to collect and re-check baggage, clear security or immigration, and purchase a
  replacement ticket if a delay causes a missed connection. Leave ample time
  and check entry requirements for the transfer point.
- A submitted booking or payment may take time to reach a final status. If the
  status remains pending or is unclear, contact support with the booking
  reference; do not assume that a pending transaction succeeded or failed.
- Features, assets, and networks may differ by deployment. Testnet support is
  for evaluation and uses test assets; it is not a production booking or
  payment environment.

## Deferred and out-of-scope capabilities

V1 does not promise universal provider or itinerary coverage, guaranteed
connection protection across separate tickets, arbitrary payment methods or
assets, split payments, or offline settlement. Additional capabilities are
deferred until they are explicitly included in a reviewed release scope and
documented as supported.

## Operational constraints

- Production use depends on a successful release go/no-go, green required CI
  checks, completed security and privacy review, deployment verification, and
  smoke checks. The launch readiness document remains the source of the
  approval decision.
- Service availability depends on the deployment's backend, database, cache,
  wallet/RPC, payment integration, and flight-provider configuration.
- Payment and refund outcomes must be verified using the deployed
  configuration and the operational procedures. The payment method document
  describes Soroban token escrow, while the booking API also documents a Stripe
  webhook for payment status. Operators must resolve which flow is enabled for
  their deployment; these notes do not imply that both flows are enabled.
- V1 security review findings and unresolved release checks must be closed or
  accepted by their accountable owners before launch. See the linked review
  records for current status and required actions.

## Support

For a pending booking, failed payment, cancellation, or refund question, use
the support channel provided by the deployment and include the booking
reference. Do not send passwords, secret keys, wallet recovery phrases, or
payment credentials to support.

# V1 Search and Booking Acceptance Walkthroughs

These repeatable scenarios exercise the existing V1 booking path in an
approved non-production deployment. They define expected outcomes; they do not
authorize production payments or expand V1 scope. Use synthetic traveler data
and test credentials only. Capture request IDs and sanitized outcomes, never
secrets or full payment credentials.

## Shared setup

- Use a deployment whose network, contract IDs, payment configuration, and
  supplier credentials have been verified with the [operator checklist](./V1_PAYMENT_METHOD.md).
- Use a supplier-supported itinerary with a future departure and a test
  traveler. Confirm the selected offer is still bookable before starting.
- Record the build, environment, scenario, result, and sanitized correlation
  ID. Keep the environment out of production and use non-production funds.
- Verify status and errors are understandable as text and that the flow can be
  completed with a keyboard. Do not include personal data in screenshots or
  test artifacts.

## 1. Successful search and booking

1. Search for a supported itinerary and select a current offer.
2. Submit one booking request with a stable idempotency key and the configured
   payment method.
3. Wait for booking confirmation or the documented terminal outcome.
4. Retrieve the booking through the traveler-facing status path.

**Pass:** search returns a valid offer; the booking is created once, payment
and supplier state agree, and the traveler can retrieve a confirmed booking.
Repeating the same request with the same idempotency key does not create a
second booking or charge. The status is exposed without internal notes or
credentials.

## 2. Declined payment

1. Use the payment provider's documented test decline scenario.
2. Submit a booking once, then inspect the traveler status and the audited
   operator view.
3. Do not retry payment while the first attempt is pending; follow the
   [payment retry guidance](../api/payment-retry.md).

**Pass:** the decline is reported as a failed payment, no confirmed booking is
shown, and no duplicate charge or second booking is created. The response
contains no provider secrets or raw internal error. A retry is possible only
after the recorded state is safe to retry.

## 3. Supplier failure or timeout

1. Configure the approved test supplier stub to return an error or time out
   after accepting the request, so the outcome is initially unknown.
2. Submit a booking once and inspect its status and reconciliation state.
3. Allow the existing retry/reconciliation path to reach a terminal outcome;
   do not issue a second booking while the first outcome is unknown.

**Pass:** the traveler sees a pending or failed state, never a false
confirmation. Reconciliation resolves the original booking without duplicate
supplier reservations or payment. Any operator recovery action is authorized,
reasoned, and audited.

## 4. Cancellation

1. Select a test booking more than 24 hours before departure and request a
   non-mutating cancellation quote.
2. Confirm that the quote reports its outcome, estimated net refund, currency,
   fees, and expiry; confirm it before expiry.
3. Repeat with a booking inside the 24-hour cancellation window, or with an
   expired quote.

**Pass:** the eligible booking can be cancelled using the server-calculated
amount. A quote expires 15 minutes after issue or at departure, whichever is
sooner. An ineligible booking or expired quote cannot be treated as a confirmed
refund; the traveler receives a clear text explanation and no refund is
created.

## 5. Refund

1. Complete a cancellation or use a provider-approved refund fixture with a
   known eligible amount.
2. Retrieve the traveler refund status while it is pending and after the
   payment rail reaches a terminal result.
3. Compare the approved amount, fee, destination, and final outcome with the
   server record.

**Pass:** integer-cent server arithmetic is authoritative; the refund goes to
the original payment destination; pending, partial, full, delayed, rejected,
and failed outcomes are not conflated. A refund is not shown as complete until
the payment rail is verified. Traveler responses omit operator notes and raw
provider errors.

## Recording results

Record pass/fail for each step, the sanitized correlation ID, and any issue
opened. A failure involving a financial mismatch, duplicate operation,
privacy leak, or unauthorized state change blocks the walkthrough and is
escalated using the [support escalation](./TRAVELER_SUPPORT_ESCALATION.md) and
[incident response](./INCIDENT_RESPONSE.md) procedures. These walkthroughs are
operational acceptance scenarios; automated unit and integration coverage
remains owned by the code paths they exercise.
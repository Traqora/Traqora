# V1 Launch Markets (Draft)

**Status:** Proposed pilot boundary for Product, Legal, Supplier, and Support
review. This is not a market activation or a representation that a deployment
is currently ready to sell tickets. Do not enable a country or accept payment
until the launch-readiness gates and applicable legal reviews are complete.

## Proposed pilot boundary

| Dimension | Draft V1 decision | Activation gate |
| --- | --- | --- |
| Traveler point of sale | United States and United Kingdom only | Confirm the seller entity, traveler eligibility rules, required disclosures, consumer protection obligations, and support readiness for each country. Other countries are deferred. |
| Supported departure airports | London Heathrow (LHR), London Gatwick (LGW), Manchester (MAN), New York JFK (JFK), and Newark Liberty (EWR) | Each airport must return bookable inventory from an enabled supplier in the target deployment. Remove any airport without verified coverage; do not imply that these are the only possible destinations. |
| Itinerary destinations | Any destination returned as bookable by the configured supplier for an allowed departure airport | Revalidate price, inventory, passenger details, and supplier acceptance before booking. No guarantee of route availability. |
| Display currencies | USD for the US point of sale; GBP for the UK point of sale | Verify exchange-rate availability and the displayed fare breakdown. Display currency does not determine the payment asset or settlement currency. |
| Booking constraints | One traveler booking per request; only supplier-returned, current offers; future departures; no split tender or offline payment | Enforce the API's existing validation, provider inventory, quote expiry, idempotency, and payment configuration. Separately ticketed self-transfers retain their existing warning and are not represented as protected connections. |

The country and airport shortlist is deliberately a proposal: repository
documentation does not establish supplier coverage, regulatory approval, or
active production configuration for these locations. Product must either
approve the shortlist with evidence or replace it before launch. This draft
does not add destination coverage, new payment methods, or any supplier.

## Currency and payment boundary

USD and GBP are display choices only. Payment assets remain deployment-specific
and must match the verified network, issuer, contract, wallet, and refund path
listed in [V1 payment and refund policy](./V1_PAYMENT_METHOD.md). Do not treat
currency conversion, a ticker, or a market in this document as evidence that an
asset or payment rail is accepted.

## Launch checklist

- [ ] Product approves the two-country pilot and airport shortlist.
- [ ] Legal and Privacy Owners approve country eligibility and disclosures.
- [ ] Supplier Owner verifies bookable inventory for each airport and records
      the tested routes and date.
- [ ] Support Owner confirms country-specific support coverage and escalation.
- [ ] Platform Owner verifies display currencies, payment configuration,
      cancellation, refund destination, and monitoring in the deployment.
- [ ] Release Manager records the decision in the
      [V1 launch readiness sign-off](../LAUNCH_READINESS.md).

Until every applicable gate is signed, describe these as draft target markets
only and follow the deployment's verified provider and payment configuration.
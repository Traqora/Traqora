# Provider offer identifiers

Issues #914, #1039 and #1050. The upstream offer identifier from search is
carried through checkout and confirmation so provider-specific failures can be
correlated to the original offer.

## Provider-neutral contract (#1039)

Every booking-ready supplier result uses the normalized `Flight` shape in
`packages/backend/src/types/flight.ts` plus three required values represented
by `ProviderNeutralFlightOffer`:

| Field | Contract |
| --- | --- |
| Normalized flight fields | Route, date/time, carrier, stops, duration, price, availability and cabin use the shared Traqora types; supplier-specific payload names do not escape the adapter. |
| `providerOfferId` | Non-empty identifier scoped to its provider. Diagnostic/correlation value only; it is not globally unique and is never accepted from a booking request. |
| `offerRef` | Opaque server-generated reference for the stored offer. This is the stable key clients use to quote/book, subject to ownership and route/price checks. |
| `offerExpiresAt` | Explicit UTC expiry returned with the search result. V1 currently sets a 30-minute lifetime; expired references fail with `409 OFFER_EXPIRED` and require a new search. |

`SupplierOfferStore` validates the provider name, supplier ID, currency, and
normalized flight's core fields before persistence. Malformed or unidentified
offers may remain visible in search but receive no `offerRef` and are not
eligible for validated-offer checkout. This does not change legacy catalog-only
booking behavior in the existing booking API. The raw supplier payload stays
server-side for repricing/order API use and is never returned to the client. A
provider adapter must map into the shared shape and pass the same contract;
adding a provider-specific public response shape is out of scope.

## Contract

- Search mapping (`mapAmadeusOfferToFlight`) sets `providerOfferId` to the
  Amadeus offer `id` when present, otherwise the synthesized flight id.
- Search saves each supplier offer in `supplier_offers` and returns an opaque
  `offerRef` with `offerExpiresAt` (30 minutes).
- `POST /api/v1/bookings` accepts an optional `offerRef`. The server loads the
  stored offer and copies its identifier to the booking's `providerOfferId` and
  `supplierOfferId`. A `providerOfferId` or price in the request is ignored.
- The stored offer must match the booked flight's route, carrier, flight number,
  departure time and price. This is checked before a seat is held.
- Confirmation payloads include `providerOfferId` via
  `confirmationWithOfferId`.
- The client confirmation view renders the offer id when the booking has one.

## Stored data

Supplier ids such as Amadeus's `"1"` are only unique within one search response,
so the id alone cannot identify an offer later. The row therefore also keeps the
unmodified supplier payload (`rawOffer`), which the supplier's pricing and order
APIs require. Load it with `supplierOfferStore.requireActive(offerRef)`. It
holds fares and segments, has no traveler data, and is never returned by the API.

An hourly job deletes expired offers that no booking refers to.

## Failure cases

| Case | Result |
| --- | --- |
| Offers cannot be saved during search | results returned without `offerRef`; error logged |
| `offerRef` is not a UUID | 400 |
| Unknown `offerRef` | 404 |
| Expired `offerRef` | 409 `OFFER_EXPIRED` with `refreshPath` |
| Offer does not match the flight, or the price changed | 409 |


- Missing, blank, or non-string identifiers throw `MissingProviderOfferIdError`
  (`MISSING_PROVIDER_OFFER_ID`).
- Confirmation of a booking whose offer id was lost fails the same way rather
  than omitting the field.

## Tests

`packages/backend/src/services/__tests__/supplierOfferStore.test.ts`,
`packages/backend/src/services/__tests__/providerOfferTracking.test.ts` and
`packages/client/tests/unit/booking-confirmation.test.tsx`.

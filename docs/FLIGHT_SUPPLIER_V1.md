# V1 Flight Supplier Decision

## Selection

Amadeus Self-Service is the first external flight supplier supported by v1.
The repository-backed inventory remains the runtime primary; Amadeus is wired
as the external failover provider when valid credentials are configured. This
is a supplier integration decision, not a commitment to use Amadeus for every
future market or booking workflow.

## V1 capabilities

- Search flight offers by route, departure date, traveler count, cabin, nonstop
  preference, maximum price, and included airline codes.
- Map supported Amadeus offers into the provider-neutral
  [V1 offer contract](./operations/PROVIDER_OFFER_TRACKING.md) and continue the
  existing on-chain inventory/reservability checks.
- Search round trips through `POST /api/v1/flights/search/round-trip`; outbound
  and inbound results have separate bounded pages and cursors. This combines
  two searches and does not create a protected connection or reservation.
- Read flight status through the existing Amadeus schedule endpoint.
- Run a credential-safe sandbox smoke check for authentication, offer search,
  and offer pricing lookup.

V1 does not create, hold, ticket, change, or cancel bookings through Amadeus.
Booking and payment remain within the existing Traqora workflow. Unsupported
filters are applied locally or omitted as documented by the adapter; an
Amadeus outage triggers the configured repository failover behavior.

## Commercial prerequisites

Before production use, the operator must provision an Amadeus Self-Service
account, confirm the applicable API product and market coverage, review current
rate limits and usage terms, and obtain production credentials/approval. The
sandbox credentials are not production credentials. V1 requires no commercial
booking/ticketing contract because those operations are not enabled.

## Sandbox setup

Set these backend environment variables using sandbox values:

```dotenv
AMADEUS_CLIENT_ID=<sandbox-client-id>
AMADEUS_CLIENT_SECRET=<sandbox-client-secret>
AMADEUS_BASE_URL=https://test.api.amadeus.com
```

The base URL defaults to the Amadeus test host. The provider smoke command
rejects non-sandbox hosts before sending credentials and does not create or
hold orders:

```bash
npm run smoke:providers --workspace=packages/backend
```

When credentials are absent, the optional provider is not added to the
failover chain and the smoke command reports a successful skip. Never commit
provider credentials or use production secrets in local development.
# V1 supported networks, payment assets, and unsupported configurations

This document distinguishes the Stellar networks the application can be
configured to use from the assets that a deployed booking flow is verified to
settle. A network or asset appearing in code or a sample configuration does not
by itself mean that it is enabled for customer payments.

## Network support matrix

| Network | V1 use | Network passphrase | Horizon | Soroban RPC | Requirements |
| --- | --- | --- | --- | --- | --- |
| Stellar Testnet | Supported for evaluation and staging; test assets have no production value. | `Test SDF Network ; September 2015` | `https://horizon-testnet.stellar.org` | `https://soroban-testnet.stellar.org` | All deployed contract IDs must be testnet IDs. Set `CONTRACTS_NETWORK=testnet` when deploying contracts in staging. |
| Stellar Mainnet | Production target, subject to release approval and deployment sign-off. | `Public Global Stellar Network ; September 2015` | `https://horizon.stellar.org` | `https://soroban-rpc.stellar.org` | All deployed contract IDs must be mainnet IDs. Set `CONTRACTS_NETWORK=mainnet` when deploying contracts in production. |
| Standalone/local | Development and isolated testing only. | `Standalone Network ; February 2017` | Local standalone endpoint | Local standalone endpoint | Not a public V1 booking or payment network. |

`STELLAR_NETWORK=production` is an alias for mainnet. `STELLAR_NETWORK`, the
network passphrase, Horizon URL, Soroban RPC URL, and contract deployment
network must agree. Do not reuse a testnet contract ID on mainnet or a mainnet
contract ID on testnet: contract addresses do not encode their network. The
shared Stellar configuration validator checks common endpoint and contract-
network mismatches when called; operators must verify that it is applied to the
deployed configuration and independently check deployed contracts and endpoints. See the
[environment reference](../ENV_REFERENCE.md) and [Stellar configuration
validation](../../packages/backend/src/config/stellarNetwork.ts).

Futurenet, arbitrary Stellar forks, bridged EVM networks, and mixed-network
configurations are outside V1 support.

## Payment asset matrix

| Asset | Network | Issuer / contract identity | V1 status |
| --- | --- | --- | --- |
| USDC | Testnet | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (Circle testnet USDC) | Candidate only: present in the default trust list, but checkout acceptance and settlement with this issuer are not verified. Test funds only. |
| USDC | Mainnet | `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN` (centre.io USDC) | Candidate only: present in the default trust list, but checkout acceptance and settlement with this issuer are not verified. Production use requires deployment evidence and release approval. |
| Native XLM | Testnet or mainnet | Network-native XLM / its network-specific Soroban Stellar Asset Contract | Not confirmed as a supported V1 booking settlement asset. The booking flow uses a configured Soroban token contract; verify that the deployed booking and wallet integration are explicitly configured for the network-specific XLM asset before enabling or advertising it. |
| TRQ or another custom token | Any | Custom contract or issuer | Not supported as a traveler booking payment asset by this V1 matrix. The repository's `contracts/packages/token` contract is the TRQ governance and loyalty token; its presence does not make it a supported booking currency. |

The issuer addresses above come from the backend's default
[`stablecoinIssuerAllowlist`](../../packages/backend/src/services/stablecoinIssuerAllowlist.ts).
That helper is not currently called by the booking route, so the list describes
the trusted stablecoin candidates in code; it does **not** prove that checkout
enforces issuer validation or that either USDC issuer is the token configured
in a deployed booking contract. A booking's Soroban `token` contract address,
the network it was deployed to, and the wallet's selected asset must match.
Operators must verify that binding against the actual deployment before taking
payments. The configured `TOKEN_CONTRACT_ID` currently refers to the deployed
token contract, whose asset metadata and supported use must be verified; a
ticker displayed by the client is not sufficient evidence.

### What the existing payment flow establishes

- The Soroban booking contract's `pay_for_booking` transfers the token contract
  recorded on the booking into escrow. It uses the Soroban token interface; it
  does not choose a currency from a ticker or enforce the stablecoin issuer
  allowlist itself.
- The backend booking API also documents Stripe payment-intent and webhook
  status handling. That off-chain payment flow is distinct from Soroban token
  escrow. A Stripe event changing a booking to `paid` does not establish that a
  particular on-chain asset is supported.
- Search quote currencies and price-oracle entries are display/accounting
  currencies. They do not define accepted settlement assets.

As a result, V1 does not claim that native XLM settlement or a particular
USDC-to-contract binding is enabled on every deployment. Before enabling
customer payment, record the selected network, deployed booking contract,
payment token contract, asset code and issuer (where applicable), and verify
that the wallet flow and refund path use the same asset. If that evidence is
missing, keep token escrow disabled for that configuration.

## Unsupported configurations

- A network passphrase, Horizon URL, Soroban RPC URL, or contract binding that
  disagrees with the selected Stellar network.
- Testnet contracts on mainnet or mainnet contracts on testnet.
- Testnet funds presented as production value, or production credentials used
  for testnet smoke checks.
- USDC with a missing issuer or an issuer other than the network-specific
  address listed above. Another issuer requires an explicit security and
  product review before it can be considered.
- Native XLM or a custom token represented only by a client-side currency code,
  without a verified network-specific Soroban token contract binding.
- Arbitrary SEP-41 tokens, bridged EVM assets, algorithmic stablecoins, and
  unverified or unreviewed token issuers.
- Split-tender or partial payment across multiple assets in one booking,
  offline settlement, cash-on-delivery, or direct on-chain card billing.

## Operator checklist

Before enabling a payment configuration:

1. Confirm the selected network, passphrase, Horizon and Soroban RPC endpoints.
2. Verify every deployed contract ID against the selected network and the
   recorded `CONTRACTS_NETWORK` binding.
3. Confirm the booking's configured token contract, asset metadata, and issuer
   against the payment asset table; do not infer support from a symbol or
   exchange-rate entry.
4. Verify checkout, escrow, confirmation, cancellation, and refund behavior
   with the same asset on the target network using non-production test funds
   first.
5. Record the evidence and obtain the required release and security approvals.

See the [V1 operator deployment runbook](./V1_DEPLOYMENT_RUNBOOK.md) for
deployment gates and the [V1 launch readiness record](../LAUNCH_READINESS.md)
for the release decision.

## V1 payment and refund policy (draft, issue #1014)

This section records a conservative draft policy, not production enablement.
The launch remains blocked until the Product, Security, and Platform Owners
approve a specific deployment configuration and verify it end to end.

### Accepted payment assets

There is no universally verified production booking asset in the current
repository evidence. The draft policy is to accept only the single asset
explicitly configured for a deployment after its network, issuer or contract,
checkout, escrow or payment intent, and refund destination have all passed the
operator checklist above. The mainnet USDC row is a candidate, not an accepted
asset; no ticker or allowlist entry alone authorizes payment. Do not advertise
or accept an asset until its exact identity and payment rail are recorded and
approved. No split tender, custom token, or automatic fallback is supported.

### Quote expiry and cancellation window

- A cancellation quote expires 15 minutes after `quotedAt`, or at flight
  departure if that occurs sooner. The quote is an estimate and does not create
  a cancellation or refund.
- The documented contract cancellation window requires the cancellation to be
  requested earlier than 24 hours before departure. At or inside 24 hours, the
  contract refund path is unavailable. Any stricter supplier fare rule still
  applies.
- Requote after expiry. The server recalculates eligibility and amount when
  cancellation is confirmed; do not rely on a stale client estimate.

### Refund calculation and timing

The server applies the applicable supplier/fare cancellation rule, subtracts
the disclosed applicable fees, and returns the net amount in integer minor
units. Backend refund arithmetic uses integer cents and rounds half up once at
the end; the client must not recalculate or override the amount. See
[Refund outcomes](./REFUND_OUTCOMES.md).

The existing refund-processing objective is p95 within 3,600 seconds for the
application's processing operation. This is not a promise of external
settlement time. Card refunds return to the original payment intent and may
take 3-5 business days to appear after processing; on-chain refunds remain
pending until their existing timelock and transaction confirmation complete.
Never display a refund as complete until the configured payment rail confirms
it. Where a provider's actual timing differs, show the recorded status and do
not promise a fixed completion date.

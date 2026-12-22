# Traqora – Decentralized Travel Booking on Stellar
//WIP

The v1 product boundaries, traveler/operator roles, and supported booking
journey are documented in [V1 Product Scope](docs/V1_PRODUCT_SCOPE.md) and the
[V1 Booking State Machine](docs/V1_BOOKING_STATE_MACHINE.md).

Traqora is a decentralized travel booking platform that allows users to book flights directly using blockchain technology on the Stellar ecosystem.

## What is Traqora?

Traqora eliminates intermediaries in the traditional travel booking system by leveraging the Stellar blockchain. This enables transparent, low-cost, and secure travel bookings with direct interaction between users and service providers.

Key benefits include:
- Transparent and immutable flight bookings
- Low transaction fees
- Direct user-to-airline interactions
- Automated refunds, cancellations, and dispute resolution via smart contracts
- Idempotent supplier booking submissions to prevent duplicate execution (Issue #1095)

## Features

### Flight Booking
Users can search and book flights directly with airlines, supported by idempotent supplier references and automatic reconciliation to prevent duplicate submissions.

### Smart Contract Management
All bookings are handled through secure Soroban-based smart contracts on the Stellar network.

### Crypto Payments
Payments can be made using stablecoins or native tokens on the Stellar platform.

### Booking Lifecycle Recovery & Refund Automation
Detailed operational documentation for booking failure recovery (supplier timeout, payment pending, contract pending, and partial completion) is available in [docs/operations/BOOKING_LIFECYCLE_RECOVERY.md](docs/operations/BOOKING_LIFECYCLE_RECOVERY.md).

### Refund Automation
Cancellations and refund processes are automatically executed via smart contracts, ensuring fast and fair resolutions.

### Governance
An optional token-based governance system allows users to vote on proposed protocol upgrades.

### Loyalty Program
Frequent travelers are rewarded through a decentralized loyalty program built into the protocol.

## Technology Stack

Traqora is built using a robust and scalable tech stack designed for performance and security on the Stellar network.

## Architecture Diagram

```mermaid
graph TD
    subgraph Client Layer
        UI[Next.js Client App] -->|JWT / REST API| BE[Express Backend API]
        UI -->|Freighter / Stellar Wallets Kit| SW[Stellar Network]
    end

    subgraph Backend Services
        BE -->|TypeORM| DB[(PostgreSQL / SQLite DB)]
        BE -->|Soroban RPC / Horizon| SW
        BE -->|Amadeus / Flight Providers| FP[External Flight Providers]
    end

    subgraph Stellar Soroban Smart Contracts
        SW --> BC[Booking Contract]
        SW --> AC[Airline Contract]
        SW --> RC[Refund & Automation Contract]
        SW --> LC[Loyalty Contract]
        SW --> GC[Governance Contract]
        SW --> TC[TRQ Token Contract]
        SW --> DC[Dispute Resolution Contract]
    end
```

Blockchain:  
- Stellar (Layer 1 blockchain)

Smart Contracts:  
- Soroban (native smart contract platform for Stellar)

Frontend:  
- Next.js
- Integrated with Stellar-compatible wallets like Freighter and Albedo

Off-chain Data Storage:  
- IPFS and Arweave are used for storing metadata securely and decentralizing file storage

Wallet Support:  
- Compatible with Freighter, Albedo, and Rabet wallets

Testing Tools:  
- Soroban CLI for smart contract development and testing
- Stellar SDK for integration testing

Monitoring & Analytics:  
- Stellar Expert for on-chain data tracking
- Dune Analytics for advanced analytics dashboards

## Architecture

Traqora is organized as a monorepo with four main areas: Soroban smart contracts, a Node/Express backend, a React client, and supporting infrastructure (monitoring and Terraform).

```mermaid
flowchart TB
    subgraph Client["Client (packages/client)"]
        UI["React + Next.js UI<br/>Wallet integration (Freighter, Albedo, Rabet)"]
    end

    subgraph Backend["Backend (packages/backend)"]
        API["Express REST API<br/>(auth, flights, bookings, refunds, disputes)"]
        Jobs["Background jobs<br/>(flight status polling, refunds,<br/>notifications, loyalty)"]
        DB[("PostgreSQL")]
        Cache[("Redis")]
    end

    subgraph Contracts["Smart Contracts (contracts/)"]
        SC["Soroban contracts on Stellar<br/>(booking, refunds, disputes, loyalty,<br/>upgrade timelock)"]
    end

    subgraph Infra["Infrastructure"]
        Mon["Monitoring (monitoring/)<br/>Prometheus, Grafana, Loki, Alertmanager"]
        TF["Terraform (terraform/)<br/>Cloud provisioning"]
    end

    Stellar(("Stellar Network"))

    UI -->|"REST / OpenAPI"| API
    UI -->|"sign & submit transactions"| Stellar
    API --> Jobs
    API --> DB
    API --> Cache
    API -->|"invoke contract"| Stellar
    Jobs -->|"invoke contract"| Stellar
    SC --- Stellar
    API -.->|metrics/logs| Mon
    TF -.->|provisions cloud resources for| Backend
```

- **`contracts/`** — Soroban (Rust) smart contracts handling booking, refunds, disputes, loyalty and upgrade governance on Stellar.
- **`packages/backend/`** — Node/Express REST API plus background jobs; persists to PostgreSQL and Redis.
- **`packages/client/`** — React/Next.js frontend with wallet integrations.
- **`monitoring/`** — Prometheus, Grafana, Loki and Alertmanager configuration (see [docs/monitoring.md](./docs/monitoring.md)).
- **`terraform/`** — Infrastructure as code for cloud environments.

For deployment procedures see [docs/deployment-guide.md](./docs/deployment-guide.md), the [V1 Operator Deployment Runbook](./docs/operations/V1_DEPLOYMENT_RUNBOOK.md) and the [Contract Deployment Runbook](./docs/operations/CONTRACT_DEPLOYMENT_RUNBOOK.md). Release accountability is recorded in the [V1 Launch Readiness Sign-off](./docs/LAUNCH_READINESS.md).

### V1 booking surface

- [V1 booking detail contract](./packages/client/docs/V1_BOOKING_DETAIL_CONTRACT.md): missing, unauthorized, pending and unavailable detail states, plus supplier schedule change display.
- [V1 cancellation eligibility rules](./packages/backend/docs/CANCELLATION_ELIGIBILITY.md): decision matrix combining platform status with supplier fare rules.

## Glossary

| Term | Definition |
|---|---|
| **Booking** | A reservation of a flight recorded off-chain in the backend and anchored on-chain via the booking Soroban contract. |
| **Refund** | The return of funds to a passenger after cancellation or service failure. Refunds can be automatic (policy-eligible) or manual (admin-reviewed). |
| **Dispute** | A formal disagreement raised by a passenger or operator over a booking or refund. Disputes are tracked off-chain and resolved via admin review or on-chain resolution. |
| **Dispute lifecycle** | `open` → `evidence_submission` → `under_review` → `resolved` → `closed`, with `appealed` re-opening a resolved dispute (see [Dispute Evidence Uploads](./packages/backend/docs/DISPUTE_EVIDENCE_UPLOADS.md)). |
| **Soroban** | The native smart contracts platform of the Stellar network, used by Traqora for booking, refund, dispute and loyalty logic. |
| **Timelock** | The mandatory 48-hour delay between scheduling and executing a contract upgrade (see [Upgrade Procedure](./contracts/UPGRADE_PROCEDURE.md)). |
| **XLM** | The native asset of the Stellar network, used to pay transaction fees. |
| **Flight sync** | Background process that polls flight status/inventory providers and keeps local flight data up to date (see [Flight Sync Runbook](./docs/operations/FLIGHT_SYNC_RUNBOOK.md)). |

## Local Development with Docker

For the complete local stack, Docker Compose starts PostgreSQL and Redis first, then the standalone Stellar node, backend, and client. PostgreSQL, Redis, and the Stellar node are required by the default backend path; the frontend client and opt-in Redis Cluster profile are optional.

Refer to the [DOCKER_SETUP.md](./DOCKER_SETUP.md) for detailed instructions.

```bash
docker compose up -d
```

## Installation & Setup

Before you begin, ensure the following tools are installed on your machine:
- [Stellar CLI](https://developers.stellar.org/docs/tools/developer-shells) (to interact with the Stellar network)
- Node.js 20.19.0 (see `.nvmrc`) and npm 10.8.2 (see `package.json`)
- Git (to clone and manage the repository)
- Docker & Docker Compose (optional, for local infrastructure dependencies)

### Step 1: Clone the Repository

Run the following commands in your terminal:

```bash
git clone https://github.com/your-username/traqora.git  
cd traqora
```

### Step 2: Configure Environment Variables

Copy the example environment variable files:
```bash
# Central env.example at repo root
cp env.example .env

# Backend env.example in packages/backend/
cp packages/backend/env.example packages/backend/.env
```
Open these files and configure the environment variables as needed. Refer to the comments in [env.example](./env.example) and [packages/backend/env.example](./packages/backend/env.example) for detailed information on types and default values.

For a single table of every variable with its type, default and description, see the [Environment Variable Reference](./docs/ENV_REFERENCE.md). It is generated from the `env.example` files. See [packages/backend/docs/ENV_DOCS.md](./packages/backend/docs/ENV_DOCS.md) for how to add a variable.

`env.example` contains local development defaults. [`env.production.example`](./env.production.example) shows production endpoints and required variable names with deliberately invalid placeholders; inject real secrets through the deployment secret manager. The v1 wallet/email identity boundary is documented in [Identity and Accounts](./docs/IDENTITY_AND_ACCOUNTS.md).

### Step 3: Install Dependencies

From the repository root, install the locked dependencies for the entire monorepo:
```bash
npm ci
```

Run the local environment check to verify runtimes, dependencies, Compose configuration, and required variable names without displaying secret values:
```bash
npm run check:local
```

After migrations are applied, add the repeatable local fixtures with `NODE_ENV=development npm run db:seed:dev --workspace=packages/backend`. For restart, migration recovery, or a full local reset, follow [Local Reset and Recovery](./docs/operations/LOCAL_RESET_RECOVERY.md).

### Step 4: Run the Application

To run both the backend and client packages in development mode:
```bash
docker compose up -d db redis stellar
npm run dev
```

Compose health checks gate backend startup on PostgreSQL, Redis, and Stellar. Check readiness with `docker compose ps`; each of those services should report `healthy` before debugging application startup.

Alternatively, you can run individual packages:
```bash
# Start backend dev server only
npm run dev --workspace=packages/backend

# Start client/frontend dev server only
npm run dev --workspace=packages/client
```

### Step 5: Connect Your Wallet

Use Freighter, Albedo, or Rabet wallet in your browser to connect and interact with the Traqora dApp.

## Testing

To run tests across all workspaces:
```bash
npm run test
```

For smart contract testing:
```bash
soroban test
```

## Production Deployment

Before deploying Traqora to a staging or production environment, review the [Production Deployment Checklist](./docs/DEPLOYMENT_CHECKLIST.md) to ensure all steps are correctly followed.

Key sections of the checklist include:
- **Pre-deployment checks** (verifying tests, building contracts, configuring secrets)
- **Soroban contract deployment** and retrieving contract IDs
- **Configuring backend and client environment variables**
- **Running database migrations**
- **Post-deployment smoke testing and health checks**
- **Rollback strategies**

## Contributing

We welcome contributions from the community. Please refer to our [Contributing Guide](./CONTRIBUTING.md) before submitting any pull requests.

## License

This project is licensed under the MIT License. See the LICENSE file for more information.

<!-- Keep zero-downtime migrations, backup restore, env-drift checks, and GDPR erasure export aligned. -->

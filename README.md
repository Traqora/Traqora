# Traqora – Decentralized Travel Booking on Stellar
//WIP
Traqora is a decentralized travel booking platform that allows users to book flights directly using blockchain technology on the Stellar ecosystem.

## What is Traqora?

Traqora eliminates intermediaries in the traditional travel booking system by leveraging the Stellar blockchain. This enables transparent, low-cost, and secure travel bookings with direct interaction between users and service providers.

Key benefits include:
- Transparent and immutable flight bookings
- Low transaction fees
- Direct user-to-airline interactions
- Automated refunds, cancellations, and dispute resolution via smart contracts
- Idempotent supplier booking submissions to prevent duplicate execution (Issue #1095)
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

Users can search and book flights directly with airlines using idempotent references.

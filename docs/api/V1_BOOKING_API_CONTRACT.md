# V1 Booking API Contract

**Contract Version:** `v1`  
**Base Path:** `/api/v1/bookings`  
**Router:** `packages/backend/src/api/routes/bookings.ts`  
**Versioned Schemas:** `packages/backend/src/api/schemas/index.ts` (`V1_BOOKING_API_CONTRACT`)

---

## 1. Authentication & Authorization

- **Traveler / User Endpoints:** All create, read, and traveler-initiated state-transition endpoints require `Authorization: Bearer <JWT>` enforced by `requireAuth` (`packages/backend/src/middleware/authMiddleware.ts`). Missing, expired, or invalid tokens return `401` (`TOKEN_MISSING`, `TOKEN_EXPIRED`, `TOKEN_INVALID`).
- **Stripe Payment Webhook:** `POST /api/v1/bookings/webhook/stripe` bypasses JWT auth and verifies the `stripe-signature` header via `stripe.webhooks.constructEvent` over the raw request `Buffer`.
- **Rate Limiting:** `bookingRateLimit` applies to all routes on `/api/v1/bookings` except `/webhook/stripe`.

---

## 2. Create Endpoint

### `POST /api/v1/bookings`

Creates a booking idempotently from a flight and server-side offer reference.

- **Authorization:** `bearerAuth` (`requireAuth`)
- **Required Headers:**
  - `Idempotency-Key`: `1..128` characters. Reusing the same key with an identical request hash replays `200 OK` (`idempotent: true`). Reusing with a different method, path, or payload returns `409 Conflict`.
- **Versioned Request Schema (`createBookingSchema` / `v1`):**
  ```json
  {
    "flightId": "uuid",
    "offerRef": "uuid (optional in legacy callers; required for validated-offer booking)",
    "repriceAccepted": "boolean (optional; required when provider price changed)",
    "passenger": {
      "email": "string (email)",
      "firstName": "string (1-100 chars, IATA letters/spaces/hyphens/apostrophes)",
      "lastName": "string (1-100 chars, IATA letters/spaces/hyphens/apostrophes)",
      "middleName": "string (optional)",
      "title": "string (optional)",
      "suffix": "string (optional)",
      "dateOfBirth": "string (optional)",
      "nationality": "string (optional)",
      "phone": "string (min 4 chars, optional)",
      "sorobanAddress": "string (min 1 char)"
    }
  }
  ```
- **Responses:**
  - `201 Created`: `{ success: true, data: Booking }`
  - `200 OK`: `{ success: true, data: Booking, idempotent: true }`
  - `400 Bad Request`: Zod validation failure or invalid/missing `Idempotency-Key`
  - `401 Unauthorized`: Missing or invalid bearer token
  - `404 Not Found`: Unknown `flightId` or `offerRef`
  - `409 Conflict`: `OFFER_EXPIRED`, `provider_reprice_requires_confirmation`, sold out, or idempotency key mismatch

---

## 3. Read Endpoints

### `GET /api/v1/bookings/:id`

- **Authorization:** `bearerAuth` (`requireAuth`)
- **Path Params (`bookingIdParamSchema`):** `id` (UUID)
- **Responses:** `200 OK` `{ success: true, data: Booking }`, `401`, `404 Booking not found`

### `GET /api/v1/bookings/:id/transaction-status`

- **Authorization:** `bearerAuth` (`requireAuth`)
- **Behavior:** Reads booking state and, if `sorobanTxHash` is set, invokes `confirmBookingTx` (`packages/backend/src/services/bookingConfirmRetry.ts`) to apply at most one idempotent status transition (`confirmed`, `already_confirmed`, `failed`, `left_pending`).
- **Responses:** `200 OK` `{ success: true, data: { bookingStatus, transactionStatus, confirmOutcome? } }`, `401`, `404`

---

## 4. State-Transition Endpoints

| Method & Path | Authorization | Request Schema (`v1`) | Preconditions / Allowed States | Transition & Responses |
| --- | --- | --- | --- | --- |
| `POST /api/v1/bookings/:id/submit-onchain` | `bearerAuth` | `submitOnchainSchema` (`{ signedXdr: string }`) | `status` is `paid` or `onchain_pending`; active `supplierOfferId` if set | Transitions to `onchain_pending` -> `onchain_submitted`; returns `202 Accepted` `{ success: true, data: Booking, soroban }`; `400`, `401`, `404`, `409` |
| `POST /api/v1/bookings/webhook/stripe` | `stripe-signature` HMAC | Raw Stripe `Event` buffer | Valid webhook signature; `payment_intent.succeeded` | Transitions matching booking to `paid` and broadcasts WebSocket status; returns `200` `{ received: true }`; `400`, `500` |
| `POST /api/v1/bookings/:id/cancel` | `bearerAuth` | None (`cancelBookingSchema`) | Non-terminal per `resolveCancelPolicyDecision`; `refunded` replays idempotently | Transitions to `refunded` when eligible; returns `200` `{ success: true, data: { success, refund, message, policy } }`; `400`, `401`, `409` (`booking_failed`, `refund_rejected`) |
| `POST /api/v1/bookings/:id/upgrade` | `bearerAuth` | `upgradeBookingSchema` (`{ targetClass }`) | Valid booking & higher cabin class | Applies cabin upgrade quote/transition; returns `200` `{ success: true, data }`; `400`, `401`, `404` |

See also: [booking-lifecycle-contract.md](../../packages/backend/docs/booking-lifecycle-contract.md) for detailed cancel and confirm state-machine semantics.

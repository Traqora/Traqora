# Traqora API Documentation

## Overview

This document describes the OpenAPI (Swagger) specification integration for the Traqora backend API.

### Passenger Names and International Character Support
Traqora supports valid international passenger names (including Unicode, diacritics, and emojis) without lossy normalization while strictly rejecting ASCII control characters (0x00-0x1F and 0x7F) for security and data integrity.

## OpenAPI Specification

The OpenAPI specification is automatically generated from zod validation schemas and serves as the single source of truth for API contracts.

### Accessing the Specification

- **Interactive Documentation**: `http://localhost:3001/api/docs`
- **Raw OpenAPI JSON**: `http://localhost:3001/api/openapi.json`
- **Worked Examples**: [EXAMPLES.md](./EXAMPLES.md) — ready-to-run request/response examples for auth, search, booking and refunds.
- **Currency & Exchange-Rate Policy**: [CURRENCY_POLICY.md](./CURRENCY_POLICY.md) — supported currencies, settlement rules, and exchange-rate freshness.
- **Deprecation & Compatibility Policy**: [DEPRECATION_AND_COMPATIBILITY_POLICY.md](./DEPRECATION_AND_COMPATIBILITY_POLICY.md) — version support, 90-day notice period, compatibility checks, and removal criteria.
- **V1 Flight Search API**: [V1_FLIGHT_SEARCH_API.md](./V1_FLIGHT_SEARCH_API.md) — airport lookup, synchronous and asynchronous search, round-trip results, pagination, validation, correlation IDs, rate limits, and cache policy.
- **V1 Booking API Contract**: [V1_BOOKING_API_CONTRACT.md](./V1_BOOKING_API_CONTRACT.md) — create, read, and state-transition endpoints with authorization and versioned request schemas.
- **Cancellation and rate limits**: see the [cancellation flow](./EXAMPLES.md#5-cancellation) and [rate limit table](./EXAMPLES.md#6-rate-limits) in EXAMPLES.md.

## Schema Organization

Zod schemas are centralized in `packages/backend/src/api/schemas/index.ts` to enable automatic OpenAPI generation.

## Validation Middleware

Request validation is enforced through middleware that validates incoming requests against the OpenAPI specification before route handlers execute.

For booking creation, the passenger's email, first and last names, and wallet
address are required. The API trims names and rejects characters outside the
supported airline format. If the primary passenger's birth date is supplied,
use a valid calendar date in `YYYY-MM-DD` format. Invalid requests return HTTP
400 before a payable booking is created.

## Supplier Booking Confirmations

After confirming a reservation with the supplier, an operator with
`booking:reconcile` may record it using
`PUT /api/v1/admin/operations/bookings/{id}/supplier-reference` with the JSON
field `supplierBookingReference`. The endpoint returns 204 for the first
recording and for retries with the same value. A different reference returns
409 and requires operator reconciliation.

The matching GET endpoint requires the same permission. It returns the
recorded value or `null` for a booking that has no supplier confirmation.
References are encrypted in the booking database and excluded from ordinary
booking queries, logs, and on-chain transactions. Use the existing Traqora
booking reference for routine support and logs.

## Client Integration

TypeScript types are automatically generated for the client package using `openapi-typescript`:

- Generated types: `packages/client/lib/generated/api.ts`
- Generation script: `npm run generate:api-types`

## Development Workflow

### Updating API Endpoints

1. Update the corresponding zod schema in `packages/backend/src/api/schemas/index.ts`
2. Run `npm run generate:openapi` to update the OpenAPI specification
3. The updated spec will be available at `/api/openapi.json` and `/api/docs`

### Adding New Endpoints

1. Add the new zod schema to `packages/backend/src/api/schemas/index.ts`
2. Update the OpenAPI generator in `packages/backend/src/api/openapi/generator.ts` to include the new path and schema
3. Run `npm run generate:openapi`

## Error Handling

All validation errors follow the standardized error format:

```json
{
  "success": false,
  "error": {
    "message": "Validation error",
    "code": "VALIDATION_ERROR",
    "details": { /* zod validation issues */ },
    "retryable": false,
    "requestId": "string",
    "timestamp": "ISO date string"
  }
}
```

Flight supplier failures have their own stable codes: see
[SUPPLIER_ERRORS.md](./SUPPLIER_ERRORS.md).

## Troubleshooting

- **Missing dependencies**: Ensure `zod-to-openapi` and `openapi-typescript` are installed
- **TypeScript errors**: Check that `@types/node` is installed for Node.js type definitions
- **Build failures**: Verify that the OpenAPI generator script runs successfully before building

## Related Files

- Backend schema registry: `packages/backend/src/api/schemas/index.ts`
- OpenAPI generator: `packages/backend/src/api/openapi/generator.ts`
- Validation middleware: `packages/backend/src/middleware/validationMiddleware.ts`
- Client type generation: `packages/client/scripts/generate-api-types.ts`

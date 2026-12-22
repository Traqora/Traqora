# Search → Book → Pay Funnel

`GET /api/v1/admin/analytics/funnel` shows how many searches turn into bookings, and how many
bookings turn into successful payments, over a time window.

- Service: `src/services/analytics/bookingFunnelService.ts`
- Route: `src/api/routes/admin/analytics.ts`. It uses the same admin auth as the other analytics
  routes: `requireAdmin` plus the `admin` role.

## Inputs

| Query param | Type     | Default          | Rules |
|-------------|----------|------------------|-------|
| `from`      | ISO date | `to` minus 30 days | Inclusive |
| `to`        | ISO date | now              | Exclusive. `from` must be earlier than `to`. The window can be at most 366 days |

## Stages

Each stage is counted separately, by `createdAt`, within `[from, to)`:

| Key      | Source | Counted when |
|----------|--------|--------------|
| `search` | `search_history_entries` | Every recorded search |
| `book`   | `bookings` | Every booking, whatever its status |
| `pay`    | `bookings` | `status` is `paid`, `onchain_pending`, `onchain_submitted`, `confirmed`, `refunded` or `refund_rejected`, which are the statuses that come after a successful payment |

`created`, `awaiting_payment`, `payment_processing` and `failed` bookings are counted as booked
but **not** paid.

## Output

```json
{
  "success": true,
  "data": {
    "window": { "from": "2026-08-26T12:00:00.000Z", "to": "2026-09-25T12:00:00.000Z" },
    "stages": [
      { "key": "search", "count": 1000, "conversionFromPrevious": 100,  "dropOffFromPrevious": 0 },
      { "key": "book",   "count": 200,  "conversionFromPrevious": 20,   "dropOffFromPrevious": 80 },
      { "key": "pay",    "count": 150,  "conversionFromPrevious": 75,   "dropOffFromPrevious": 25 }
    ],
    "overallConversionRate": 15
  }
}
```

- Rates are percentages rounded to one decimal place.
- If the previous stage has a count of 0, the rate is `null`. The endpoint never divides by zero.
- `overallConversionRate` is `pay / search`.
- Searches are recorded only for signed-in users, so bookings can outnumber searches. In that
  case the rate is reported as calculated and can go above 100. It is not capped.

## Definitions

Each metric is defined below. Every count uses the same window, `[from, to)`, and the same
`createdAt` cut-off.

| Metric | Numerator | Denominator | Notes |
|--------|-----------|-------------|-------|
| `search` count | Rows in `search_history_entries` | None | Signed-in searches only |
| `book` count | Rows in `bookings` | None | Every status, including cancelled |
| `pay` count | `bookings` rows with a paid status | None | Cohort by booking `createdAt`, not by payment time |
| Conversion from previous (`book`) | `book` count | `search` count | Percent, one decimal. `null` if the denominator is 0 |
| Conversion from previous (`pay`) | `pay` count | `book` count | Percent, one decimal. `null` if the denominator is 0 |
| Drop-off from previous | `100 - conversionFromPrevious` | None | `null` when conversion is `null` |
| `overallConversionRate` | `pay` count | `search` count | Not capped. Can exceed 100 |

A booking is counted by when it was created. A booking created in the window and paid after
it is still counted in `pay` for this window, and a booking paid in the window but created
before it is not counted.

## Cancellations and refunds

The funnel decides each booking's treatment from its current `status`. It does not keep a
history of status changes.

| Status | `book` | `pay` | Why |
|--------|--------|-------|-----|
| `created`, `awaiting_payment`, `payment_processing`, `failed` | Counted | Not counted | Never paid |
| `cancelled` | Counted | Not counted | Cancelled. The enum also has `CANCELED`, which is treated the same way |
| `paid`, `onchain_pending`, `onchain_submitted`, `confirmed` | Counted | Counted | Paid |
| `refunded`, `refund_rejected` | Counted | Counted | Paid first. The refund is a later step, so these stay in `pay` |

**Open point (for maintainers):** a booking that is paid and then cancelled is counted in
`pay` only if its status after cancellation is one of the paid statuses above. If the
cancellation flow sets the status to `cancelled` or `CANCELED` instead, the booking leaves
`pay` for the window that contains its creation date. This document describes the current
code. It does not change the rule. Settle the intended behaviour before any dashboard relies
on `pay` for net revenue.

## Error cases

| Case | Response |
|------|----------|
| `from` or `to` is not a parseable date | `400` `Validation Error` |
| `from >= to` | `400` `from must be before to` |
| The window is longer than 366 days | `400` `Funnel window may not exceed 366 days` |
| Missing or invalid admin credentials | `401` |
| Non-admin role (for example `support`) | `403` |

## Example

```bash
curl -H 'X-Admin-Api-Key: <key>' \
  'http://localhost:3001/api/v1/admin/analytics/funnel?from=2026-09-01T00:00:00Z&to=2026-09-08T00:00:00Z'
```

## Tests

```bash
npm run test -- tests/services/analytics/bookingFunnelService.test.ts tests/admin-analytics-funnel.integration.test.ts
```

The old `src/analytics/funnel.js` returns hard-coded royalty-distribution sample data. Nothing
uses it, and this endpoint does not use it either.

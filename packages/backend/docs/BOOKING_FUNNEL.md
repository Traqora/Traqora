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

`created`, `awaiting_payment`, `payment_processing`, `failed`, `cancelled` and `CANCELED` bookings
are counted as booked but **not** paid.

## Canonical metric definitions

These are the definitions to use whenever a booking funnel number is quoted, on a dashboard or in a
report. If a number is calculated differently, it is not one of these metrics and should be named
differently.

Owner: `src/services/analytics/bookingFunnelService.ts` is the source of truth. A change to a
definition must update the service, this page and
`tests/services/analytics/bookingFunnelService.test.ts` in the same pull request. The test fails if
this page and `PAID_BOOKING_STATUSES` disagree.

Every metric uses the same time window: `[from, to)` on the row's `createdAt`, in UTC. `from` is
included and `to` is not. The default is the 30 days before `to`, and the longest window is 366
days.

| Metric | Field | Events included | Numerator | Denominator | Cancellation treatment |
|--------|-------|-----------------|-----------|-------------|------------------------|
| Searches | `stages[search].count` | One row in `search_history_entries` per search by a signed-in user. Anonymous searches are not recorded | Count of searches | None | Not applicable |
| Bookings | `stages[book].count` | Every row in `bookings`, whatever its status | Count of bookings | None | Cancelled, failed and refunded bookings are still counted |
| Payments | `stages[pay].count` | Bookings whose current status is in `PAID_BOOKING_STATUSES` | Count of paid bookings | None | `refunded` and `refund_rejected` are counted, because payment succeeded before the refund. `cancelled` and `CANCELED` are not counted |
| Search → book conversion | `stages[book].conversionFromPrevious` | As above | Bookings | Searches | As for Bookings |
| Book → pay conversion | `stages[pay].conversionFromPrevious` | As above | Payments | Bookings | Cancelled bookings stay in the denominator and are not in the numerator, so they lower the rate |
| Drop-off | `stages[*].dropOffFromPrevious` | As above | `100 - conversionFromPrevious` | Same as the matching conversion | Same as the matching conversion |
| Overall conversion | `overallConversionRate` | As above | Payments | Searches | As for Payments |

Rules that apply to every metric:

- **Stages are counted separately, not as a cohort.** A booking created inside the window is
  counted even if its search happened before `from`. Nothing links a booking to its search.
- **Payment is judged by the booking's status when the report runs.** A booking created inside the
  window and paid after `to` is still counted as paid. Running the same past window again can
  therefore give a different `pay` count.
- **Rates** are percentages rounded to one decimal place. A rate is `null` when its denominator is
  0. Rates are not capped at 100 (see [Output](#output)).

### How each booking status is counted

Every `BookingStatus` is counted in `book`. This table shows which ones are also counted in `pay`.

<!-- funnel-status-table:start -->
| Status | Counted in `pay` | Why |
|--------|------------------|-----|
| `created` | No | Payment has not started |
| `awaiting_payment` | No | Payment has not been made |
| `payment_processing` | No | Payment has not succeeded yet |
| `failed` | No | Payment failed |
| `cancelled` | No | Cancelled. The service reads only the current status, so a paid booking that is later set to `cancelled` leaves the `pay` stage |
| `CANCELED` | No | Same as `cancelled` (older spelling) |
| `paid` | Yes | Payment succeeded |
| `onchain_pending` | Yes | Paid, waiting for on-chain submission |
| `onchain_submitted` | Yes | Paid and submitted on-chain |
| `confirmed` | Yes | Paid and confirmed |
| `refunded` | Yes | Paid, then refunded. The payment still happened |
| `refund_rejected` | Yes | Paid, and the refund request was rejected |
<!-- funnel-status-table:end -->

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

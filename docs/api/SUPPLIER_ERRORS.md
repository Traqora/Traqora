# Flight supplier errors

When flight search has to rely on an external supplier and the supplier cannot
answer, `GET /api/v1/flights/search` responds with one of the codes below as
`application/problem+json`. The codes and statuses are stable. Branch on `code`,
not on `detail`.

| `code` | HTTP | `retryable` | Meaning | What a client should do |
| --- | --- | --- | --- | --- |
| `SUPPLIER_TIMEOUT` | 504 | `true` | No answer within the deadline | Offer a retry |
| `SUPPLIER_RATE_LIMITED` | 503 | `true` | The supplier's limit, or our own outbound limit, was reached | Wait for `Retry-After` when present, then retry |
| `SUPPLIER_INVALID_REQUEST` | 422 | `false` | The supplier rejected the search parameters | Ask the user to change the search |
| `SUPPLIER_UNAVAILABLE` | 503 | usually `true` | Outage, network failure, or supplier credentials rejected | Retry later. `retryable: false` means an operator has to act |

Parameters that fail our own validation still return `400 BAD_REQUEST`. A `429`
means the *client* exceeded its limit, which is why a supplier limit is a `503`.

```json
{
  "type": "https://traqora.com/errors/supplier-rate-limited",
  "title": "Supplier Busy",
  "status": 503,
  "detail": "Flight search is busy right now. Please try again shortly.",
  "code": "SUPPLIER_RATE_LIMITED",
  "retryable": true,
  "retryAfterMs": 2500
}
```

Responses never contain the supplier's name, its response body or provider
details. Those are in the server logs, under the same `requestId`.

`POST /api/v1/flights/multi-city` searches each segment separately. A segment
whose search fails is returned with no flights instead of failing the itinerary.

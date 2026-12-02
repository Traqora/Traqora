# Booking API V1

## Authorized Booking Detail Retrieval

Use `get_booking_authorized(caller: Address, booking_id: u64)` to read a booking's
details. The call requires `caller` to authorize the request and only returns the
booking when `caller` is the booking's passenger (owner), the airline operator
associated with the booking, or the trusted oracle configured on the contract.
Any other caller is rejected with `Unauthorized query access`.

## Booking List Pagination

- `get_paginated_bookings(offset: u64, limit: u32)` returns bookings in ascending
  `booking_id` order starting at booking id `offset`.
- `get_passenger_bookings_paginated(passenger: Address, offset: u32, limit: u32)`
  returns one passenger's bookings in ascending `booking_id` order, skipping the
  first `offset` matches.

Both calls reject `limit` values above 100 with `Limit too large`, so a single
page is always bounded.

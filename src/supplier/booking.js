// Client-side guard for supplier booking submissions (Issue #1095).
//
// Every submission must carry an idempotency key (the supplier reference).
// A key that was already submitted is rejected so a retry can never create a
// duplicate supplier booking; the on-chain contract performs the same check
// via `create_booking_with_ref` / `reserve_seat_with_ref`.

const submittedKeys = new Set();

function submitSupplierBooking(request = {}) {
  const { idempotencyKey } = request;
  if (!idempotencyKey) {
    throw new Error('Missing idempotencyKey for booking submission');
  }
  if (submittedKeys.has(idempotencyKey)) {
    throw new Error('Duplicate supplier booking submission detected');
  }
  submittedKeys.add(idempotencyKey);
  return { success: true, idempotencyKey };
}

function resetSubmittedKeys() {
  submittedKeys.clear();
}

module.exports = { submitSupplierBooking, resetSubmittedKeys };

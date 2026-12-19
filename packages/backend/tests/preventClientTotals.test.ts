import { assertNoClientPaymentTotal } from '../src/api/routes/bookings';

describe('Prevent client-controlled payment totals (#1082)', () => {
  it('allows payloads without client-supplied totals', () => {
    expect(() =>
      assertNoClientPaymentTotal({
        flightId: '550e8400-e29b-41d4-a716-446655440000',
        passenger: { email: 'a@example.com', firstName: 'Ada', lastName: 'Lovelace', sorobanAddress: 'G123' },
      }),
    ).not.toThrow();
  });

  it('rejects payloads attempting to override amountCents, priceCents, price, or total', () => {
    expect(() =>
      assertNoClientPaymentTotal({
        flightId: '550e8400-e29b-41d4-a716-446655440000',
        amountCents: 1,
        price: 0.01,
      }),
    ).toThrow(/Client-supplied payment totals are not accepted/);
  });
});

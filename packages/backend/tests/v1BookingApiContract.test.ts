import {
  V1_BOOKING_CONTRACT_VERSION,
  V1_BOOKING_API_CONTRACT,
  bookingIdParamSchema,
  createBookingSchema,
  submitOnchainSchema,
  upgradeBookingSchema,
} from '../src/api/schemas';

describe('V1 Booking API Contract (#1088)', () => {
  it('defines versioned create, read, and state-transition endpoints with auth', () => {
    expect(V1_BOOKING_CONTRACT_VERSION).toBe('v1');
    expect(V1_BOOKING_API_CONTRACT.basePath).toBe('/api/v1/bookings');

    const { endpoints } = V1_BOOKING_API_CONTRACT;
    expect(endpoints.create).toMatchObject({
      method: 'POST',
      path: '/api/v1/bookings',
      auth: 'bearerAuth',
      headers: ['Idempotency-Key'],
    });
    expect(endpoints.read).toMatchObject({
      method: 'GET',
      path: '/api/v1/bookings/:id',
      auth: 'bearerAuth',
    });
    expect(endpoints.submitOnchain).toMatchObject({
      method: 'POST',
      path: '/api/v1/bookings/:id/submit-onchain',
      auth: 'bearerAuth',
    });
    expect(endpoints.cancel).toMatchObject({
      method: 'POST',
      path: '/api/v1/bookings/:id/cancel',
      auth: 'bearerAuth',
    });
    expect(endpoints.transactionStatus).toMatchObject({
      method: 'GET',
      path: '/api/v1/bookings/:id/transaction-status',
      auth: 'bearerAuth',
    });
  });

  it('validates v1 createBookingSchema including offerRef, repriceAccepted, and IATA names', () => {
    const valid = createBookingSchema.safeParse({
      flightId: '550e8400-e29b-41d4-a716-446655440000',
      offerRef: '550e8400-e29b-41d4-a716-446655440001',
      repriceAccepted: true,
      passenger: {
        email: 'traveler@example.com',
        firstName: 'Ada',
        lastName: "O'Connor-Smith",
        sorobanAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      },
    });
    expect(valid.success).toBe(true);

    const invalidName = createBookingSchema.safeParse({
      flightId: '550e8400-e29b-41d4-a716-446655440000',
      passenger: {
        email: 'traveler@example.com',
        firstName: 'Ada123!',
        lastName: 'Lovelace',
        sorobanAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      },
    });
    expect(invalidName.success).toBe(false);

    const invalidOfferRef = createBookingSchema.safeParse({
      flightId: '550e8400-e29b-41d4-a716-446655440000',
      offerRef: 'not-a-uuid',
      passenger: {
        email: 'traveler@example.com',
        firstName: 'Ada',
        lastName: 'Lovelace',
        sorobanAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      },
    });
    expect(invalidOfferRef.success).toBe(false);
  });

  it('validates bookingIdParamSchema and state-transition request schemas', () => {
    expect(bookingIdParamSchema.safeParse({ id: '550e8400-e29b-41d4-a716-446655440000' }).success).toBe(true);
    expect(bookingIdParamSchema.safeParse({ id: 'bad-id' }).success).toBe(false);

    expect(submitOnchainSchema.safeParse({ signedXdr: 'AAAA' }).success).toBe(true);
    expect(submitOnchainSchema.safeParse({ signedXdr: '' }).success).toBe(false);

    expect(upgradeBookingSchema.safeParse({ targetClass: 'business' }).success).toBe(true);
    expect(upgradeBookingSchema.safeParse({ targetClass: 'spaceship' }).success).toBe(false);
  });
});

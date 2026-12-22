/**
 * Integration tests for issue #1053: Handle unavailable inventory during checkout.
 *
 * Covers:
 *   - Normal booking creation (supplier confirms availability → 201, booking saved)
 *   - Supplier reports unavailable via injected check → 409, no booking record left
 *   - Flight status CANCELLED → 409, no booking record left
 */

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/index';
import { AppDataSource, initDataSource } from '../src/db/dataSource';
import { Flight } from '../src/db/entities/Flight';
import { Booking } from '../src/db/entities/Booking';
import { Passenger } from '../src/db/entities/Passenger';
import { config } from '../src/config';
import { BookingOrchestrationService } from '../src/services/bookingOrchestrationService';
import { InventoryUnavailableError } from '../src/utils/errors';

// ── Shared mocks ──────────────────────────────────────────────────────────────

jest.mock('../src/services/stripe', () => ({
  stripe: {
    paymentIntents: {
      create: jest.fn(async () => ({ id: 'pi_inv_test', client_secret: 'cs_inv_test' })),
    },
    webhooks: {
      constructEvent: jest.fn((body: Buffer) => {
        const parsed = JSON.parse(body.toString('utf8'));
        return { type: parsed.type, data: { object: parsed.data?.object ?? parsed.data } };
      }),
    },
  },
  stripeWebhookSecret: 'whsec_inv_test',
}));

jest.mock('../src/services/soroban', () => ({
  buildCreateBookingUnsignedXdr: jest.fn(async () => ({ xdr: 'unsigned_xdr_inv' })),
  submitSignedSorobanXdr: jest.fn(async () => ({ txHash: 'txhash_inv' })),
  signAndSubmitCreateBooking: jest.fn(async () => ({ txHash: 'txhash_inv', bookingId: '1' })),
  getTransactionStatus: jest.fn(async () => ({ status: 'success', result: { bookingId: '1' } })),
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const validToken = jwt.sign(
  {
    walletAddress: 'GABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZA',
    walletType: 'freighter',
  },
  config.jwtSecret,
  { expiresIn: '1h' },
);

function idempKey(): string {
  return `inv-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Inventory unavailability during checkout (issue #1053)', () => {
  let scheduledFlight: Flight;
  let cancelledFlight: Flight;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    await initDataSource();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const flightRepo = AppDataSource.getRepository(Flight);

    scheduledFlight = await flightRepo.save(
      flightRepo.create({
        flightNumber: 'INV100',
        airlineCode: 'AA',
        fromAirport: 'JFK',
        toAirport: 'LAX',
        departureTime: new Date(Date.now() + 86400000 * 10),
        arrivalTime: new Date(Date.now() + 86400000 * 10 + 3600000 * 6),
        priceCents: 30000,
        seatsAvailable: 50,
        airlineSorobanAddress: 'GAAIRLINEINV',
        status: 'SCHEDULED',
      }),
    );

    cancelledFlight = await flightRepo.save(
      flightRepo.create({
        flightNumber: 'INV200',
        airlineCode: 'UA',
        fromAirport: 'SFO',
        toAirport: 'ORD',
        departureTime: new Date(Date.now() + 86400000 * 5),
        arrivalTime: new Date(Date.now() + 86400000 * 5 + 3600000 * 4),
        priceCents: 20000,
        seatsAvailable: 10,
        airlineSorobanAddress: 'GAAIRLINEINV2',
        status: 'CANCELLED',
      }),
    );
  });

  afterEach(async () => {
    const bookingRepo = AppDataSource.getRepository(Booking);
    const passengerRepo = AppDataSource.getRepository(Passenger);
    const flightRepo = AppDataSource.getRepository(Flight);
    await bookingRepo.delete({});
    await passengerRepo.delete({});
    await flightRepo.delete({});
  });

  afterAll(async () => {
    if (AppDataSource.isInitialized) await AppDataSource.destroy();
  });

  // ── Normal path ─────────────────────────────────────────────────────────────

  describe('Normal booking creation (supplier available)', () => {
    it('returns 201 and persists the booking when the offer is available', async () => {
      const res = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: scheduledFlight.id,
          passenger: {
            email: 'happy@example.com',
            firstName: 'Happy',
            lastName: 'Path',
            sorobanAddress: 'GHAPPYPATH1',
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('id');

      const bookingRepo = AppDataSource.getRepository(Booking);
      const saved = await bookingRepo.findOne({ where: { id: res.body.data.id } });
      expect(saved).not.toBeNull();
    });

    it('decrements seat inventory on a successful booking', async () => {
      const flightRepo = AppDataSource.getRepository(Flight);
      const before = scheduledFlight.seatsAvailable;

      await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: scheduledFlight.id,
          passenger: {
            email: 'seat@example.com',
            firstName: 'Seat',
            lastName: 'Dec',
            sorobanAddress: 'GSEATDEC1',
          },
        });

      const after = await flightRepo.findOne({ where: { id: scheduledFlight.id } });
      expect(after!.seatsAvailable).toBe(before - 1);
    });
  });

  // ── Unavailability path ─────────────────────────────────────────────────────

  describe('Booking creation when supplier reports offer unavailable', () => {
    it('returns 409 with OFFER_UNAVAILABLE code when flight status is CANCELLED', async () => {
      const res = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: cancelledFlight.id,
          passenger: {
            email: 'gone@example.com',
            firstName: 'Offer',
            lastName: 'Gone',
            sorobanAddress: 'GOFFERGONE1',
          },
        });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('OFFER_UNAVAILABLE');
      expect(res.body.error.retryable).toBe(true);
      expect(res.body.error.details.flightId).toBe(cancelledFlight.id);
    });

    it('returns 409 with OFFER_UNAVAILABLE when local inventory is exhausted (sold out)', async () => {
      const flightRepo = AppDataSource.getRepository(Flight);
      const soldOut = await flightRepo.save(
        flightRepo.create({
          flightNumber: 'INV300',
          airlineCode: 'DL',
          fromAirport: 'BOS',
          toAirport: 'MIA',
          departureTime: new Date(Date.now() + 86400000 * 7),
          arrivalTime: new Date(Date.now() + 86400000 * 7 + 3600000 * 3),
          priceCents: 15000,
          seatsAvailable: 0,
          airlineSorobanAddress: 'GAAIRLINEINV3',
          status: 'SCHEDULED',
        }),
      );

      const bookingRepo = AppDataSource.getRepository(Booking);
      const before = await bookingRepo.count();

      const res = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: soldOut.id,
          passenger: {
            email: 'soldout@example.com',
            firstName: 'Sold',
            lastName: 'Out',
            sorobanAddress: 'GSOLDOUT1',
          },
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('OFFER_UNAVAILABLE');
      expect(res.body.error.details.flightId).toBe(soldOut.id);
      expect(await bookingRepo.count()).toBe(before);
    });

    it('does not expose supplier error details in the 409 response body', async () => {
      const res = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: cancelledFlight.id,
          passenger: {
            email: 'leak@example.com',
            firstName: 'No',
            lastName: 'Leak',
            sorobanAddress: 'GNOLEAK1',
          },
        });

      expect(res.status).toBe(409);
      // The response must not include internal supplier error messages
      const body = JSON.stringify(res.body);
      expect(body).not.toMatch(/amadeus/i);
      expect(body).not.toMatch(/stack/i);
      // No booking ID in the 409 body
      expect(res.body.data).toBeUndefined();
    });

    it('leaves no dangling booking record after a CANCELLED-flight rejection', async () => {
      const bookingRepo = AppDataSource.getRepository(Booking);
      const before = await bookingRepo.count();

      await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: cancelledFlight.id,
          passenger: {
            email: 'nodangle@example.com',
            firstName: 'No',
            lastName: 'Dangle',
            sorobanAddress: 'GNODANGLE1',
          },
        });

      const after = await bookingRepo.count();
      expect(after).toBe(before);
    });

    it('does not decrement seat inventory when the offer is unavailable', async () => {
      const flightRepo = AppDataSource.getRepository(Flight);
      const before = cancelledFlight.seatsAvailable;

      await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${validToken}`)
        .set('Idempotency-Key', idempKey())
        .send({
          flightId: cancelledFlight.id,
          passenger: {
            email: 'noseat@example.com',
            firstName: 'No',
            lastName: 'Seat',
            sorobanAddress: 'GNOSEAT1',
          },
        });

      const after = await flightRepo.findOne({ where: { id: cancelledFlight.id } });
      expect(after!.seatsAvailable).toBe(before);
    });
  });

  // ── InventoryUnavailableError unit-level (service layer) ───────────────────

  describe('BookingOrchestrationService — injected supplier check', () => {
    it('throws InventoryUnavailableError when the injected supplier check rejects', async () => {
      const flightRepo = AppDataSource.getRepository(Flight);
      const flight = await flightRepo.findOne({ where: { id: scheduledFlight.id } });

      const supplierCheck = jest.fn().mockRejectedValue(
        new InventoryUnavailableError(scheduledFlight.id, 'Offer expired per Amadeus'),
      );

      const service = new BookingOrchestrationService(supplierCheck);

      await expect(
        service.createBooking({
          flightId: scheduledFlight.id,
          passenger: {
            email: 'unit@example.com',
            firstName: 'Unit',
            lastName: 'Test',
            sorobanAddress: 'GUNIT1',
          },
          idempotencyKey: idempKey(),
        }),
      ).rejects.toThrow(InventoryUnavailableError);

      expect(supplierCheck).toHaveBeenCalledWith(expect.objectContaining({ id: scheduledFlight.id }));
    });

    it('leaves no booking record when the injected supplier check throws InventoryUnavailableError', async () => {
      const bookingRepo = AppDataSource.getRepository(Booking);
      const before = await bookingRepo.count();

      const service = new BookingOrchestrationService(
        async (_flight) => {
          throw new InventoryUnavailableError(_flight.id, 'No seats per Amadeus');
        },
      );

      try {
        await service.createBooking({
          flightId: scheduledFlight.id,
          passenger: {
            email: 'unitnodangle@example.com',
            firstName: 'Unit',
            lastName: 'NoDangle',
            sorobanAddress: 'GUNITNODANGLE1',
          },
          idempotencyKey: idempKey(),
        });
      } catch {
        // expected
      }

      const after = await bookingRepo.count();
      expect(after).toBe(before);
    });

    it('does not call the supplier check for a CANCELLED flight (early exit)', async () => {
      const supplierCheck = jest.fn();
      const service = new BookingOrchestrationService(supplierCheck);

      await expect(
        service.createBooking({
          flightId: cancelledFlight.id,
          passenger: {
            email: 'early@example.com',
            firstName: 'Early',
            lastName: 'Exit',
            sorobanAddress: 'GEARLYEXIT1',
          },
          idempotencyKey: idempKey(),
        }),
      ).rejects.toThrow(InventoryUnavailableError);

      // Supplier check should never be reached for a known-cancelled flight
      expect(supplierCheck).not.toHaveBeenCalled();
    });
  });

  // ── InventoryUnavailableError properties ──────────────────────────────────

  describe('InventoryUnavailableError', () => {
    it('carries the flightId and the OFFER_UNAVAILABLE code', () => {
      const err = new InventoryUnavailableError('flight-123');
      expect(err.flightId).toBe('flight-123');
      expect(err.code).toBe('OFFER_UNAVAILABLE');
      expect(err.statusCode).toBe(409);
      expect(err.retryable).toBe(true);
    });

    it('accepts a custom message', () => {
      const err = new InventoryUnavailableError('flight-456', 'Seats sold out upstream');
      expect(err.message).toBe('Seats sold out upstream');
    });
  });
});

/**
 * Booking ownership checks (#1143).
 *
 * Every booking-scoped view must resolve the booking through
 * `getBookingForRequester`, so guessing another account's booking id yields
 * the same 404 as a booking that does not exist.
 */
import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

const OWNER = 'GOWNERWALLETADDRESS';
const STRANGER = 'GSTRANGERWALLETADDRESS';
const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const FLIGHT_ID = '22222222-2222-4222-8222-222222222222';

const booking = {
  id: BOOKING_ID,
  flight: { id: FLIGHT_ID },
  passenger: { id: 'passenger-1', sorobanAddress: OWNER },
  metadata: {},
};

const mockFindOne = jest.fn();
const mockSave = jest.fn(async (value: unknown) => value);

jest.mock('../src/db/dataSource', () => ({
  AppDataSource: {
    getRepository: jest.fn(() => ({ findOne: mockFindOne, save: mockSave })),
  },
}));

// Native profiler binary is platform-specific and irrelevant to these tests.
jest.mock('@sentry/profiling-node', () => ({ nodeProfilingIntegration: jest.fn(() => ({})) }));

jest.mock('../src/middleware/authMiddleware', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    const wallet = req.header('x-test-wallet');
    if (wallet) (req as any).user = { walletAddress: wallet };
    next();
  },
}));

const mockSeatService = {
  getSeatAvailability: jest.fn(async () => ({ seatMap: { 12: { A: { price: 2000 } } } })),
  lockSeat: jest.fn(async () => undefined),
  releaseSeatLock: jest.fn(async () => undefined),
  selectSeat: jest.fn(async () => undefined),
  getSeatHolds: jest.fn(async () => []),
};
jest.mock('../src/services/seatAvailabilityService', () => ({
  get seatAvailabilityService() {
    return mockSeatService;
  },
}));

const mockInflightService = {
  addMeals: jest.fn(async () => []),
  addWiFi: jest.fn(async () => []),
  addBaggage: jest.fn(async () => []),
  addEntertainment: jest.fn(async () => []),
  getBookingServices: jest.fn(async () => ({ meals: [], wifi: [], baggage: [], entertainment: [] })),
  calculateServicePricing: jest.fn(() => ({ totalCents: 0 })),
  removeService: jest.fn(async () => undefined),
};
jest.mock('../src/services/inflightServicesService', () => ({
  get inflightServicesService() {
    return mockInflightService;
  },
}));

import { getBookingForRequester } from '../src/middleware/bookingAccess';
import serviceRoutes from '../src/api/routes/services';
import { NotFoundError, UnauthorizedError } from '../src/utils/errors';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/services', serviceRoutes);
  // Minimal error mapper: surface the AppError status code.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.statusCode || 500).json({ error: err.message });
  });
  return app;
}

beforeEach(() => {
  mockFindOne.mockReset();
  mockFindOne.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === BOOKING_ID ? booking : null,
  );
  mockSave.mockClear();
  Object.values(mockSeatService).forEach((fn) => fn.mockClear());
  Object.values(mockInflightService).forEach((fn) => fn.mockClear());
});

describe('getBookingForRequester', () => {
  const req = (wallet?: string) =>
    ({ user: wallet ? { walletAddress: wallet } : undefined }) as unknown as Request;

  it('returns the booking to its owner', async () => {
    await expect(getBookingForRequester(BOOKING_ID, req(OWNER))).resolves.toBe(booking);
  });

  it('hides another account’s booking behind a not-found error', async () => {
    await expect(getBookingForRequester(BOOKING_ID, req(STRANGER))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('reports a missing booking with the same not-found error', async () => {
    await expect(
      getBookingForRequester('33333333-3333-4333-8333-333333333333', req(OWNER)),
    ).rejects.toThrow('Booking not found');
  });

  it('rejects unauthenticated requests', async () => {
    await expect(getBookingForRequester(BOOKING_ID, req())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('fails closed when the booking has no owner', async () => {
    mockFindOne.mockResolvedValueOnce({ ...booking, passenger: undefined });
    await expect(getBookingForRequester(BOOKING_ID, req(OWNER))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('services routes enforce booking ownership', () => {
  const app = buildApp();

  const cases: Array<{
    name: string;
    method: 'get' | 'post' | 'delete';
    path: string;
    body?: Record<string, unknown>;
    sideEffect: jest.Mock;
  }> = [
    {
      name: 'GET in-flight services',
      method: 'get',
      path: `/api/v1/services/inflight/${BOOKING_ID}`,
      sideEffect: mockInflightService.getBookingServices,
    },
    {
      name: 'POST pricing',
      method: 'post',
      path: '/api/v1/services/pricing',
      body: { bookingId: BOOKING_ID },
      sideEffect: mockInflightService.getBookingServices,
    },
    {
      name: 'DELETE a service',
      method: 'delete',
      path: `/api/v1/services/${BOOKING_ID}/meal/meal-1`,
      sideEffect: mockInflightService.removeService,
    },
    {
      name: 'POST seat selection',
      method: 'post',
      path: '/api/v1/services/seat',
      body: { bookingId: BOOKING_ID, seatNumber: '12A' },
      sideEffect: mockSeatService.selectSeat,
    },
    {
      name: 'POST seat lock',
      method: 'post',
      path: '/api/v1/services/seat/lock',
      body: { bookingId: BOOKING_ID, flightId: FLIGHT_ID, seatNumber: '12A' },
      sideEffect: mockSeatService.lockSeat,
    },
    {
      name: 'POST seat unlock',
      method: 'post',
      path: '/api/v1/services/seat/unlock',
      body: { bookingId: BOOKING_ID, flightId: FLIGHT_ID, seatNumber: '12A' },
      sideEffect: mockSeatService.releaseSeatLock,
    },
    {
      name: 'POST legacy in-flight services',
      method: 'post',
      path: '/api/v1/services/inflight',
      body: { bookingId: BOOKING_ID, services: [{ type: 'meal', option: 'vegan' }] },
      sideEffect: mockSave,
    },
  ];

  it.each(cases)('$name: owner is allowed', async ({ method, path, body, sideEffect }) => {
    const res = await request(app)[method](path).set('x-test-wallet', OWNER).send(body);
    expect(res.status).toBe(200);
    expect(sideEffect).toHaveBeenCalled();
  });

  it.each(cases)(
    '$name: another account gets 404 and nothing happens',
    async ({ method, path, body, sideEffect }) => {
      const res = await request(app)[method](path).set('x-test-wallet', STRANGER).send(body);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Booking not found');
      expect(sideEffect).not.toHaveBeenCalled();
    },
  );

  it.each(cases)('$name: unauthenticated request is rejected', async ({ method, path, body, sideEffect }) => {
    const res = await request(app)[method](path).send(body);
    expect(res.status).toBe(401);
    expect(sideEffect).not.toHaveBeenCalled();
  });
});

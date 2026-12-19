import { OfferExpiredError } from '../src/services/checkoutOfferExpiry';
import { supplierOfferStore } from '../src/services/supplierOfferStore';
import type { SupplierOffer } from '../src/db/entities/SupplierOffer';

const mockFlight = {
  id: '550e8400-e29b-41d4-a716-446655440010',
  flightNumber: 'TQ202',
  airlineSorobanAddress: 'GAAIRLINE',
  fromAirport: 'JFK',
  toAirport: 'LHR',
  departureTime: new Date('2026-12-25T10:00:00.000Z'),
  arrivalTime: new Date('2026-12-25T22:00:00.000Z'),
  airlineCode: 'TQ',
  seatsAvailable: 5,
  priceCents: 50000,
  status: 'scheduled',
  dataSource: 'mock',
};

const mockTravelerWallet = 'GABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZA';
const mockPassenger = {
  email: 'traveler@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  sorobanAddress: mockTravelerWallet,
};

const idempotencyStore = new Map<string, any>();
const bookingsStore = new Map<string, any>();

const createQueryBuilderMock = {
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  execute: jest.fn(async () => ({ affected: 1 })),
};

const flightRepo = {
  findOne: jest.fn(async () => mockFlight),
  createQueryBuilder: jest.fn(() => createQueryBuilderMock),
  increment: jest.fn(async () => ({ affected: 1 })),
};

const passengerRepo = {
  create: jest.fn((data: any) => ({ id: 'pax-1', ...data })),
  save: jest.fn(async (entity: any) => entity),
};

const bookingRepo = {
  create: jest.fn((data: any) => ({ id: '550e8400-e29b-41d4-a716-446655440099', ...data })),
  save: jest.fn(async (entity: any) => {
    bookingsStore.set(entity.id, entity);
    return entity;
  }),
  findOne: jest.fn(async ({ where }: any) => bookingsStore.get(where?.id) ?? null),
};

const idempotencyRepo = {
  findOne: jest.fn(async ({ where }: any) => idempotencyStore.get(where?.key) ?? null),
  create: jest.fn((data: any) => ({ id: `idem-${data.key}`, ...data })),
  save: jest.fn(async (entity: any) => {
    idempotencyStore.set(entity.key, entity);
    return entity;
  }),
};

jest.mock('../src/db/dataSource', () => ({
  AppDataSource: {
    getRepository: jest.fn((entity: any) => {
      switch (entity?.name) {
        case 'Flight':
          return flightRepo;
        case 'Passenger':
          return passengerRepo;
        case 'Booking':
          return bookingRepo;
        case 'IdempotencyKey':
          return idempotencyRepo;
        default:
          return { findOne: jest.fn(), create: jest.fn(), save: jest.fn() };
      }
    }),
  },
}));

jest.mock('../src/config', () => ({
  config: {
    contracts: { token: 'TEST_TOKEN' },
    email: { host: 'localhost', port: 587, user: '', pass: '', from: 'noreply@traqora.test' },
  },
}));

jest.mock('../src/services/soroban', () => ({
  signAndSubmitCreateBooking: jest.fn(),
  getTransactionStatus: jest.fn(),
}));

import { BookingOrchestrationService } from '../src/services/bookingOrchestrationService';

describe('createPendingBookingFromValidatedOffer (#1089)', () => {
  let service: BookingOrchestrationService;

  beforeEach(() => {
    idempotencyStore.clear();
    bookingsStore.clear();
    jest.clearAllMocks();
    service = new BookingOrchestrationService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates an awaiting_payment booking from a server-verified unexpired offer and authenticated traveler', async () => {
    const requireForFlight = jest
      .spyOn(supplierOfferStore, 'requireForFlight')
      .mockResolvedValue({
        id: '550e8400-e29b-41d4-a716-446655440001',
        providerOfferId: 'AMA-99',
        priceCents: 50000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 60_000),
        rawOffer: {},
      } as SupplierOffer);

    const booking = await service.createPendingBookingFromValidatedOffer({
      flightId: mockFlight.id,
      passenger: mockPassenger,
      idempotencyKey: 'idem-valid-offer-1',
      walletAddress: mockTravelerWallet,
      offerRef: '550e8400-e29b-41d4-a716-446655440001',
    });

    expect(requireForFlight).toHaveBeenCalledWith(
      '550e8400-e29b-41d4-a716-446655440001',
      mockFlight,
      { enforcePriceMatch: false },
    );
    expect(booking.status).toBe('awaiting_payment');
    expect(booking.walletAddress).toBe(mockTravelerWallet);
    expect(booking.supplierOfferId).toBe('550e8400-e29b-41d4-a716-446655440001');
    expect(booking.providerOfferId).toBe('AMA-99');
  });

  it('rejects unauthenticated requests without reserving a seat', async () => {
    await expect(
      service.createPendingBookingFromValidatedOffer({
        flightId: mockFlight.id,
        passenger: mockPassenger,
        idempotencyKey: 'idem-unauth',
        offerRef: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    expect(flightRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejects wallet mismatch between authenticated traveler and passenger', async () => {
    await expect(
      service.createPendingBookingFromValidatedOffer({
        flightId: mockFlight.id,
        passenger: mockPassenger,
        idempotencyKey: 'idem-mismatch',
        walletAddress: 'GDIFFERENTWALLETADDRESS000000000000000000000000000000000',
        offerRef: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(flightRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejects missing offerRef before reserving a seat', async () => {
    await expect(
      service.createPendingBookingFromValidatedOffer({
        flightId: mockFlight.id,
        passenger: mockPassenger,
        idempotencyKey: 'idem-no-offer',
        walletAddress: mockTravelerWallet,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(flightRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejects expired offers with 409 OFFER_EXPIRED before reserving a seat', async () => {
    jest.spyOn(supplierOfferStore, 'requireForFlight').mockRejectedValue(
      new OfferExpiredError({
        actionable: false,
        actionableUntil: '2026-01-01T00:00:00.000Z',
        offerExpiresAt: '2026-01-01T00:00:00.000Z',
        sessionExpiresAt: '2026-01-01T00:00:00.000Z',
        code: 'OFFER_EXPIRED',
        refreshPath: '/api/v1/flights/search',
        message: 'Offer expired',
      }),
    );

    await expect(
      service.createPendingBookingFromValidatedOffer({
        flightId: mockFlight.id,
        passenger: mockPassenger,
        idempotencyKey: 'idem-expired',
        walletAddress: mockTravelerWallet,
        offerRef: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'OFFER_EXPIRED' });

    expect(flightRepo.createQueryBuilder).not.toHaveBeenCalled();
  });
});

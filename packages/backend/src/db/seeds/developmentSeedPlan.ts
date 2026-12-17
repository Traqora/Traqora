export interface DevelopmentSeedPlan {
  referenceTime: string;
  users: Array<{ walletAddress: string; walletType: 'freighter' | 'albedo' | 'rabet' }>;
  flights: Array<{
    id: string;
    flightNumber: string;
    airlineCode: string;
    fromAirport: string;
    toAirport: string;
    departureTime: string;
    arrivalTime: string;
    seatsAvailable: number;
    priceCents: number;
    status: string;
    dataSource: string;
  }>;
  passengers: Array<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
  }>;
  bookings: Array<{
    id: string;
    flightId: string;
    passengerId: string;
    walletAddress: string;
    status: 'created' | 'awaiting_payment' | 'confirmed' | 'cancelled';
    amountCents: number;
    idempotencyKey: string;
  }>;
}

const REFERENCE_TIME = '2030-01-15T12:00:00.000Z';
const seedId = (tail: string) => `d0000000-0000-4000-8000-${tail.padStart(12, '0')}`;

const SEEDED_USERS: DevelopmentSeedPlan['users'] = [
  { walletAddress: `G${'A'.repeat(55)}`, walletType: 'freighter' },
  { walletAddress: `G${'B'.repeat(55)}`, walletType: 'albedo' },
  { walletAddress: `G${'C'.repeat(55)}`, walletType: 'rabet' },
];

const SEEDED_FLIGHTS: DevelopmentSeedPlan['flights'] = [
  {
    id: seedId('101'), flightNumber: 'TQ101', airlineCode: 'TQ', fromAirport: 'JFK', toAirport: 'LHR',
    departureTime: '2030-01-16T08:00:00.000Z', arrivalTime: '2030-01-16T15:00:00.000Z',
    seatsAvailable: 148, priceCents: 45250, status: 'SCHEDULED', dataSource: 'DEV_SEED',
  },
  {
    id: seedId('102'), flightNumber: 'TQ202', airlineCode: 'TQ', fromAirport: 'LOS', toAirport: 'DXB',
    departureTime: '2030-01-17T10:30:00.000Z', arrivalTime: '2030-01-17T18:15:00.000Z',
    seatsAvailable: 93, priceCents: 68900, status: 'SCHEDULED', dataSource: 'DEV_SEED',
  },
  {
    id: seedId('103'), flightNumber: 'TQ303', airlineCode: 'TQ', fromAirport: 'GRU', toAirport: 'MIA',
    departureTime: '2030-01-18T14:00:00.000Z', arrivalTime: '2030-01-18T22:45:00.000Z',
    seatsAvailable: 0, priceCents: 73400, status: 'CANCELLED', dataSource: 'DEV_SEED',
  },
  {
    id: seedId('104'), flightNumber: 'TQ404', airlineCode: 'TQ', fromAirport: 'CPT', toAirport: 'NBO',
    departureTime: '2030-01-19T06:00:00.000Z', arrivalTime: '2030-01-19T10:30:00.000Z',
    seatsAvailable: 124, priceCents: 38600, status: 'DELAYED', dataSource: 'DEV_SEED',
  },
];

const SEEDED_PASSENGERS: DevelopmentSeedPlan['passengers'] = [
  { id: seedId('201'), email: 'ada@example.test', firstName: 'Ada', lastName: 'Lovelace', phone: '' },
  { id: seedId('202'), email: 'grace@example.test', firstName: 'Grace', lastName: 'Hopper', phone: '' },
  { id: seedId('203'), email: 'alan@example.test', firstName: 'Alan', lastName: 'Turing', phone: '' },
  { id: seedId('204'), email: 'katherine@example.test', firstName: 'Katherine', lastName: 'Johnson', phone: '' },
];

const SEEDED_BOOKINGS: DevelopmentSeedPlan['bookings'] = [
  {
    id: seedId('301'), flightId: seedId('101'), passengerId: seedId('201'),
    walletAddress: SEEDED_USERS[0].walletAddress, status: 'confirmed', amountCents: 45250,
    idempotencyKey: 'dev-seed-booking-301',
  },
  {
    id: seedId('302'), flightId: seedId('102'), passengerId: seedId('202'),
    walletAddress: SEEDED_USERS[1].walletAddress, status: 'awaiting_payment', amountCents: 68900,
    idempotencyKey: 'dev-seed-booking-302',
  },
  {
    id: seedId('303'), flightId: seedId('103'), passengerId: seedId('203'),
    walletAddress: SEEDED_USERS[2].walletAddress, status: 'cancelled', amountCents: 73400,
    idempotencyKey: 'dev-seed-booking-303',
  },
  {
    id: seedId('304'), flightId: seedId('104'), passengerId: seedId('204'),
    walletAddress: SEEDED_USERS[0].walletAddress, status: 'created', amountCents: 38600,
    idempotencyKey: 'dev-seed-booking-304',
  },
];

export function assertDevelopmentSeedEnvironment(environment: string | undefined): void {
  if (environment !== 'development') {
    throw new Error('Development seed refused: set NODE_ENV=development to write local-only fixtures.');
  }
}

export function buildDevelopmentSeedPlan(): DevelopmentSeedPlan {
  return {
    referenceTime: REFERENCE_TIME,
    users: SEEDED_USERS.map((row) => ({ ...row })),
    flights: SEEDED_FLIGHTS.map((row) => ({ ...row })),
    passengers: SEEDED_PASSENGERS.map((row) => ({ ...row })),
    bookings: SEEDED_BOOKINGS.map((row) => ({ ...row })),
  };
}

export function selectUnseededRows<T extends { id: string }>(
  rows: readonly T[],
  existingIds: readonly string[],
): T[] {
  const existing = new Set(existingIds);
  return rows.filter((row) => !existing.has(row.id));
}
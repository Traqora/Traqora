import { buildItinerarySnapshot } from '../src/services/itinerarySnapshot';
import type { Flight as FlightEntity } from '../src/db/entities/Flight';
import type { SupplierOffer } from '../src/db/entities/SupplierOffer';

const flight = {
  id: 'flight-1',
  flightNumber: 'AA100',
  airlineCode: 'AA',
  fromAirport: 'JFK',
  toAirport: 'LAX',
  departureTime: new Date('2026-06-01T09:00:00Z'),
  arrivalTime: new Date('2026-06-01T12:00:00Z'),
  seatsAvailable: 7,
  priceCents: 50000,
  status: 'SCHEDULED',
  dataSource: 'AMADEUS',
} as FlightEntity;

const offer = {
  id: 'offer-1',
  providerOfferId: 'AMA-9',
  priceCents: 40000,
  currency: 'USD',
  expiresAt: new Date('2026-06-01T10:00:00Z'),
  rawOffer: {
    itineraries: [
      {
        segments: [
          {
            departure: { iataCode: 'JFK', at: '2026-06-01T09:00:00', carrierCode: 'AA' },
            arrival: { iataCode: 'LAX', at: '2026-06-01T12:00:00' },
            number: '100',
            class: 'Y',
          },
        ],
      },
    ],
  },
} as SupplierOffer;

describe('buildItinerarySnapshot', () => {
  it('freezes flight, offer and segment detail', () => {
    const snapshot = buildItinerarySnapshot({
      flight,
      offer,
      now: new Date('2026-05-31T12:00:00Z'),
    });

    expect(snapshot.version).toBe(1);
    expect(snapshot.bookedAt).toBe('2026-05-31T12:00:00.000Z');
    expect(snapshot.flight).toMatchObject({
      id: 'flight-1',
      flightNumber: 'AA100',
      fromAirport: 'JFK',
      toAirport: 'LAX',
      priceCents: 50000,
      seatsAvailableAtBooking: 7,
    });
    expect(snapshot.offer).toMatchObject({
      supplierOfferId: 'offer-1',
      providerOfferId: 'AMA-9',
      priceCents: 40000,
      offerExpiresAt: '2026-06-01T10:00:00.000Z',
    });
    expect(snapshot.offer?.segments).toEqual([
      expect.objectContaining({ origin: 'JFK', destination: 'LAX', carrier: 'AA' }),
    ]);
    expect(snapshot.reprice).toBeNull();
  });

  it('records the reprice confirmation when present', () => {
    const snapshot = buildItinerarySnapshot({
      flight,
      offer,
      reprice: {
        acceptedCents: 40000,
        confirmedCents: 50000,
        deltaCents: 10000,
        travelerAccepted: true,
      },
    });
    expect(snapshot.reprice).toMatchObject({ travelerAccepted: true, deltaCents: 10000 });
  });

  it('handles bookings without a supplier offer', () => {
    const snapshot = buildItinerarySnapshot({ flight, offer: null });
    expect(snapshot.offer).toBeNull();
    expect(snapshot.flight.id).toBe('flight-1');
  });
});

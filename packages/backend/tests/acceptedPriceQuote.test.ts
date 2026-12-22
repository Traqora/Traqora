import { buildAcceptedPriceQuote, buildItinerarySnapshot } from '../src/services/itinerarySnapshot';

describe('Persist accepted price quote (#1083)', () => {
  it('captures exact quote, currency, expiry, and supplier reference on itinerary snapshot', () => {
    const now = new Date('2026-12-17T18:00:00.000Z');
    const expiresAt = new Date('2026-12-17T18:30:00.000Z');
    const offer: any = {
      id: 'offer-uuid-1',
      providerOfferId: 'AMA-123',
      priceCents: 45999,
      currency: 'USD',
      expiresAt,
      rawOffer: {},
    };
    const flight: any = {
      id: 'flight-1',
      flightNumber: 'TQ100',
      airlineCode: 'TQ',
      fromAirport: 'JFK',
      toAirport: 'LHR',
      departureTime: new Date('2026-12-25T10:00:00.000Z'),
      arrivalTime: new Date('2026-12-25T22:00:00.000Z'),
      priceCents: 45999,
      seatsAvailable: 4,
      status: 'scheduled',
      dataSource: 'amadeus',
    };

    const snapshot = buildItinerarySnapshot({ flight, offer, now });
    expect(snapshot.acceptedQuote).toEqual({
      quotedCents: 45999,
      currency: 'USD',
      expiresAt: expiresAt.toISOString(),
      supplierOfferId: 'offer-uuid-1',
      providerOfferId: 'AMA-123',
      acceptedAt: now.toISOString(),
    });
    expect(buildAcceptedPriceQuote(null, now)).toBeNull();
  });
});

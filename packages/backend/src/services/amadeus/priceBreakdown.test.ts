import { extractPriceBreakdown } from './amadeusFlightDataProvider';
import type { AmadeusFlightData } from '../../types/flightSync';

describe('extractPriceBreakdown (#1079)', () => {
  it('returns per-traveler baseFare, taxes, fees, and total when supplier provides base', () => {
    const offer = {
      id: 'offer-1',
      price: {
        currency: 'USD',
        base: '400.00',
        total: '480.00',
        grandTotal: '480.00',
        fees: [{ amount: '20.00', type: 'SUPPLIER' }],
      },
      travelerPricings: [{ travelerId: '1' }, { travelerId: '2' }],
    } as unknown as AmadeusFlightData;

    expect(extractPriceBreakdown(offer)).toEqual({
      baseFare: 200,
      taxes: 30,
      fees: 10,
      total: 240,
      currency: 'USD',
    });
  });

  it('returns undefined when supplier omits base fare breakdown', () => {
    const offer = {
      id: 'offer-2',
      price: {
        currency: 'USD',
        grandTotal: '300.00',
      },
    } as unknown as AmadeusFlightData;

    expect(extractPriceBreakdown(offer)).toBeUndefined();
  });
});

import { CurrencyService } from '../src/services/currencyService';
import { convertFlightSearchResultCurrency } from '../src/services/flightSearchCurrency';

describe('Supported currency validation (#1080)', () => {
  it('accepts supported currencies and normalizes case', () => {
    expect(CurrencyService.isSupportedCurrency('usd')).toBe(true);
    expect(CurrencyService.assertSupportedCurrency(' eur ')).toBe('EUR');
  });

  it('rejects unsupported currencies with 400 UNSUPPORTED_CURRENCY', async () => {
    expect(() => CurrencyService.assertSupportedCurrency('XYZ')).toThrow(/Unsupported currency: XYZ/);
    await expect(CurrencyService.getInstance().getRates('XYZ')).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      convertFlightSearchResultCurrency(
        { data: [], pagination: { pageSize: 20, hasMore: false, nextCursor: null } } as any,
        'XYZ',
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

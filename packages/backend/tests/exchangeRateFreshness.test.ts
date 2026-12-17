import { CurrencyService } from '../src/services/currencyService';

describe('Exchange-rate source and freshness (#1081)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('records source, rateTimestamp, and maxAcceptableAgeMs on conversion and rate metadata', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline test'));
    const svc = CurrencyService.getInstance();

    const result = await svc.convert(100, 'USD', 'EUR');
    expect(result.source).toBe('fallback');
    expect(typeof result.rateTimestamp).toBe('string');
    expect(Number.isNaN(Date.parse(result.rateTimestamp!))).toBe(false);
    expect(result.maxAcceptableAgeMs).toBe(60 * 60 * 1000);
    expect(result.isStale).toBe(false);

    const meta = svc.getRateMetadata('USD');
    expect(meta.source).toBe('fallback');
    expect(meta.maxAcceptableAgeMs).toBe(60 * 60 * 1000);
  });
});

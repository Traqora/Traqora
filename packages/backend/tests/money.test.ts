import { describe, expect, it } from '@jest/globals';
import {
  MoneyError,
  addMoney,
  compareMoney,
  createMoney,
  currencyExponent,
  formatMoney,
  isMoney,
  isZeroMoney,
  moneyEquals,
  moneyFromMajor,
  moneyToMajor,
  negateMoney,
  subtractMoney,
  sumMoney,
} from '../src/utils/money';

describe('currencyExponent', () => {
  it('returns CLDR minor-unit exponents', () => {
    expect(currencyExponent('USD')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
    expect(currencyExponent('KWD')).toBe(3);
  });

  it('normalizes lowercase codes', () => {
    expect(currencyExponent('usd')).toBe(2);
  });

  it('rejects malformed codes', () => {
    expect(() => currencyExponent('US')).toThrow(MoneyError);
    expect(() => currencyExponent('USDD')).toThrow(MoneyError);
  });
});

describe('createMoney / moneyFromMajor / moneyToMajor', () => {
  it('creates money from integer minor units', () => {
    expect(createMoney(1999, 'USD')).toEqual({ amountMinor: 1999, currency: 'USD' });
  });

  it('rejects non-integer and unsafe amounts', () => {
    expect(() => createMoney(19.99, 'USD')).toThrow(MoneyError);
    expect(() => createMoney(Number.MAX_SAFE_INTEGER + 1, 'USD')).toThrow(MoneyError);
    expect(() => createMoney(100, 'usd1')).toThrow(MoneyError);
  });

  it('converts major units using the currency exponent', () => {
    expect(moneyFromMajor(19.99, 'USD')).toEqual({ amountMinor: 1999, currency: 'USD' });
    expect(moneyFromMajor(19.99, 'jpy')).toEqual({ amountMinor: 20, currency: 'JPY' });
    expect(moneyFromMajor(1.2345, 'KWD')).toEqual({ amountMinor: 1235, currency: 'KWD' });
  });

  it('rejects non-finite major amounts', () => {
    expect(() => moneyFromMajor(NaN, 'USD')).toThrow(MoneyError);
    expect(() => moneyFromMajor(Infinity, 'USD')).toThrow(MoneyError);
  });

  it('round-trips major units', () => {
    const money = moneyFromMajor(123.45, 'USD');
    expect(moneyToMajor(money)).toBeCloseTo(123.45);
    expect(moneyToMajor(createMoney(500, 'JPY'))).toBe(500);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts within one currency', () => {
    const a = createMoney(1000, 'USD');
    const b = createMoney(250, 'USD');
    expect(addMoney(a, b)).toEqual({ amountMinor: 1250, currency: 'USD' });
    expect(subtractMoney(a, b)).toEqual({ amountMinor: 750, currency: 'USD' });
  });

  it('sums a list of amounts', () => {
    const monies = [createMoney(100, 'USD'), createMoney(200, 'USD'), createMoney(50, 'USD')];
    expect(sumMoney(monies)).toEqual({ amountMinor: 350, currency: 'USD' });
    expect(sumMoney([])).toEqual({ amountMinor: 0, currency: 'USD' });
  });

  it('rejects mixed-currency arithmetic', () => {
    const usd = createMoney(100, 'USD');
    const eur = createMoney(100, 'EUR');
    expect(() => addMoney(usd, eur)).toThrow(MoneyError);
    expect(() => subtractMoney(usd, eur)).toThrow(MoneyError);
    expect(() => compareMoney(usd, eur)).toThrow(MoneyError);
    expect(sumMoney([usd, eur])).toThrow(MoneyError);
  });

  it('compares, negates, and checks equality', () => {
    const a = createMoney(100, 'USD');
    const b = createMoney(200, 'USD');
    expect(compareMoney(a, b)).toBe(-1);
    expect(compareMoney(b, a)).toBe(1);
    expect(compareMoney(a, createMoney(100, 'USD'))).toBe(0);
    expect(negateMoney(a)).toEqual({ amountMinor: -100, currency: 'USD' });
    expect(moneyEquals(a, createMoney(100, 'usd'))).toBe(true);
    expect(isZeroMoney(createMoney(0, 'USD'))).toBe(true);
  });
});

describe('formatMoney / isMoney', () => {
  it('formats with Intl currency style', () => {
    expect(formatMoney(createMoney(1999, 'USD'), 'en-US')).toBe('$19.99');
    expect(formatMoney(createMoney(500, 'JPY'), 'ja-JP')).toContain('500');
  });

  it('validates the Money shape', () => {
    expect(isMoney({ amountMinor: 100, currency: 'USD' })).toBe(true);
    expect(isMoney({ amountMinor: 10.5, currency: 'USD' })).toBe(false);
    expect(isMoney({ amountMinor: 100, currency: 'US' })).toBe(false);
    expect(isMoney(null)).toBe(false);
    expect(isMoney('USD 1.00')).toBe(false);
  });
});

import { CurrencyService } from '../services/currencyService';

/**
 * Canonical money representation for Traqora.
 *
 * Rules
 * -----
 * - Amounts are ALWAYS stored and passed as integer minor units
 *   (`amountMinor`), never as floating-point major units. `$19.99` is
 *   `{ amountMinor: 1999, currency: 'USD' }`.
 * - `currency` is an ISO 4217 alphabetic code, uppercase (e.g. `USD`, `JPY`).
 *   Non-ISO codes (e.g. `USDC`) are tolerated but fall back to 2 decimals.
 * - Minor-unit exponents come from CLDR via `Intl.NumberFormat`
 *   (`currencyExponent`), so zero-decimal currencies like JPY and
 *   three-decimal currencies like KWD are handled correctly.
 * - Arithmetic (`addMoney`, `subtractMoney`, `compareMoney`) only operates
 *   within a single currency; mixed-currency math must go through an
 *   explicit conversion first.
 * - Persistence convention: integer column `<name>Cents`/`amountMinor`
 *   plus `currency` varchar — matching `Booking.amountCents`,
 *   `Flight.priceCents`, `PriceObservation.priceCents`, etc.
 * - `Money` is JSON-serializable as-is; API boundaries may still emit
 *   legacy major-unit floats during migration, but new code should carry
 *   `Money` end-to-end.
 */
export interface Money {
  /** Integer amount in minor units (e.g. cents for USD, whole yen for JPY). */
  amountMinor: number;
  /** ISO 4217 currency code, uppercase. */
  currency: string;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const exponentCache = new Map<string, number>();

const normalizeCurrency = (currency: string): string => {
  const code = currency.trim().toUpperCase();
  if (!CURRENCY_CODE_PATTERN.test(code)) {
    throw new MoneyError(`Invalid currency code: ${JSON.stringify(currency)}`);
  }
  return code;
};

/**
 * Number of minor units per major unit for a currency (USD→2, JPY→0, KWD→3).
 * Falls back to the configured currency table, then to 2.
 */
export const currencyExponent = (currency: string): number => {
  const code = normalizeCurrency(currency);
  const cached = exponentCache.get(code);
  if (cached !== undefined) {
    return cached;
  }

  let exponent: number;
  try {
    exponent = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).resolvedOptions().maximumFractionDigits;
  } catch {
    exponent = CurrencyService.CURRENCY_CONFIG[code]?.decimals ?? 2;
  }

  exponentCache.set(code, exponent);
  return exponent;
};

export const isMoney = (value: unknown): value is Money => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<Money>;
  return (
    typeof candidate.amountMinor === 'number' &&
    Number.isSafeInteger(candidate.amountMinor) &&
    typeof candidate.currency === 'string' &&
    CURRENCY_CODE_PATTERN.test(candidate.currency)
  );
};

/** Build a `Money` from an integer minor-unit amount. */
export const createMoney = (amountMinor: number, currency: string): Money => {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new MoneyError(
      `amountMinor must be a safe integer, got ${amountMinor}`,
    );
  }
  return { amountMinor, currency: normalizeCurrency(currency) };
};

/**
 * Convert a major-unit amount (e.g. `19.99` dollars) to `Money`.
 * Rounds half-up to the currency's minor unit — the only place float
 * arithmetic is allowed to touch money.
 */
export const moneyFromMajor = (amount: number, currency: string): Money => {
  if (!Number.isFinite(amount)) {
    throw new MoneyError(`Major-unit amount must be finite, got ${amount}`);
  }
  const exponent = currencyExponent(currency);
  const amountMinor = Math.round(amount * 10 ** exponent);
  return createMoney(amountMinor, currency);
};

/** Convert to a major-unit number for display/legacy boundaries. */
export const moneyToMajor = (money: Money): number => {
  return money.amountMinor / 10 ** currencyExponent(money.currency);
};

const assertSameCurrency = (a: Money, b: Money): void => {
  if (a.currency !== b.currency) {
    throw new MoneyError(
      `Currency mismatch: ${a.currency} vs ${b.currency}. Convert explicitly before operating.`,
    );
  }
};

export const addMoney = (a: Money, b: Money): Money => {
  assertSameCurrency(a, b);
  return createMoney(a.amountMinor + b.amountMinor, a.currency);
};

export const subtractMoney = (a: Money, b: Money): Money => {
  assertSameCurrency(a, b);
  return createMoney(a.amountMinor - b.amountMinor, a.currency);
};

/** Sum a list of same-currency amounts; empty list yields zero. */
export const sumMoney = (monies: readonly Money[], currency?: string): Money => {
  if (monies.length === 0) {
    const code = currency ?? 'USD';
    return createMoney(0, code);
  }
  return monies.slice(1).reduce((total, money) => addMoney(total, money), monies[0]);
};

/** -1, 0, or 1. Same-currency only. */
export const compareMoney = (a: Money, b: Money): -1 | 0 | 1 => {
  assertSameCurrency(a, b);
  if (a.amountMinor < b.amountMinor) return -1;
  if (a.amountMinor > b.amountMinor) return 1;
  return 0;
};

export const moneyEquals = (a: Money, b: Money): boolean => {
  return a.currency === b.currency && a.amountMinor === b.amountMinor;
};

export const isZeroMoney = (money: Money): boolean => money.amountMinor === 0;

export const negateMoney = (money: Money): Money => {
  return createMoney(-money.amountMinor, money.currency);
};

/**
 * Locale-aware formatted string, e.g. "$19.99" or "19,99 €".
 * Falls back to `CODE amount` for currencies Intl rejects.
 */
export const formatMoney = (money: Money, locale?: string): string => {
  const code = normalizeCurrency(money.currency);
  const major = money.amountMinor / 10 ** currencyExponent(code);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(currencyExponent(code))}`;
  }
};

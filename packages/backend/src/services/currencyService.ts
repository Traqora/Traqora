import { BadRequestError } from '../utils/errors';
import { logger } from '../utils/logger';

export type ExchangeRateSource = 'exchangerate-api' | 'fallback' | 'identity';

export interface ConversionResult {
  amount: number;
  from: string;
  to: string;
  rate: number;
  fee: number;
  total: number;
  timestamp: Date;
  rateAge?: number; // milliseconds since rate was fetched
  isStale?: boolean; // whether rate exceeded staleness threshold
  /** Origin of the exchange rate used for conversion (#1081). */
  source?: ExchangeRateSource;
  /** ISO-8601 timestamp when the underlying exchange rate was fetched (#1081). */
  rateTimestamp?: string;
  /** Maximum acceptable rate age in milliseconds (#1081). */
  maxAcceptableAgeMs?: number;
}

interface RateCache {
  rates: Record<string, number>;
  timestamp: number;
  fetchedAt: number; // Track when the rate was actually fetched from API
  source: Exclude<ExchangeRateSource, 'identity'>;
}

export interface RoundsPolicy {
  roundingMode: 'HALF_UP' | 'DOWN' | 'NEAREST';
  minDecimals: number;
  maxDecimals: number;
}

export class CurrencyService {
  private static instance: CurrencyService;
  private cache: Map<string, RateCache> = new Map();
  private readonly cacheTtlMs = 5 * 60 * 1000; // 5 minutes cache validity
  private readonly staleThresholdMs = 60 * 60 * 1000; // 1 hour - reject rates older than this
  private readonly feeRate = 0.005;
  private readonly apiBaseUrl =
    process.env.CURRENCY_API_BASE_URL || 'https://api.exchangerate-api.com/v4/latest';
  
  private roundingPolicy: RoundsPolicy = {
    roundingMode: 'HALF_UP',
    minDecimals: 0,
    maxDecimals: 8,
  };

  public static readonly SUPPORTED_CURRENCIES = [
    'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD',
    'NGN', 'KES', 'ZAR', 'BRL', 'INR', 'CNY',
  ] as const;

  public static readonly CURRENCY_CONFIG: Record<string, { symbol: string; name: string; locale: string; decimals: number }> = {
    USD: { symbol: '$', name: 'US Dollar', locale: 'en-US', decimals: 2 },
    EUR: { symbol: '€', name: 'Euro', locale: 'de-DE', decimals: 2 },
    GBP: { symbol: '£', name: 'British Pound', locale: 'en-GB', decimals: 2 },
    JPY: { symbol: '¥', name: 'Japanese Yen', locale: 'ja-JP', decimals: 0 },
    CAD: { symbol: 'C$', name: 'Canadian Dollar', locale: 'en-CA', decimals: 2 },
    AUD: { symbol: 'A$', name: 'Australian Dollar', locale: 'en-AU', decimals: 2 },
    NGN: { symbol: '₦', name: 'Nigerian Naira', locale: 'en-NG', decimals: 2 },
    KES: { symbol: 'KSh', name: 'Kenyan Shilling', locale: 'sw-KE', decimals: 2 },
    ZAR: { symbol: 'R', name: 'South African Rand', locale: 'en-ZA', decimals: 2 },
    BRL: { symbol: 'R$', name: 'Brazilian Real', locale: 'pt-BR', decimals: 2 },
    INR: { symbol: '₹', name: 'Indian Rupee', locale: 'en-IN', decimals: 2 },
    CNY: { symbol: '¥', name: 'Chinese Yuan', locale: 'zh-CN', decimals: 2 },
  };

  private fallbackRates: Record<string, number> = {
    USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.5, CAD: 1.36, AUD: 1.53,
    NGN: 1550, KES: 145, ZAR: 18.5, BRL: 5.05, INR: 83.5, CNY: 7.24,
  };

  private constructor() {}

  public static getInstance(): CurrencyService {
    if (!CurrencyService.instance) {
      CurrencyService.instance = new CurrencyService();
    }
    return CurrencyService.instance;
  }

  public getSupportedCurrencies(): readonly string[] {
    return CurrencyService.SUPPORTED_CURRENCIES;
  }

  public static isSupportedCurrency(code: string): boolean {
    const normalized = String(code ?? '').trim().toUpperCase();
    return (CurrencyService.SUPPORTED_CURRENCIES as readonly string[]).includes(normalized);
  }

  public static assertSupportedCurrency(code: string): string {
    const normalized = String(code ?? '').trim().toUpperCase();
    if (!CurrencyService.isSupportedCurrency(normalized)) {
      throw new BadRequestError(`Unsupported currency: ${normalized || String(code)}`, {
        code: 'UNSUPPORTED_CURRENCY',
        supportedCurrencies: CurrencyService.SUPPORTED_CURRENCIES,
      });
    }
    return normalized;
  }

  public async getRates(baseCurrency: string = 'USD'): Promise<Record<string, number>> {
    const base = CurrencyService.assertSupportedCurrency(baseCurrency);
    const cached = this.cache.get(base);
    const now = Date.now();
    
    if (cached && now - cached.timestamp < this.cacheTtlMs) {
      return cached.rates;
    }

    try {
      const response = await fetch(`${this.apiBaseUrl}/${base}`);
      if (!response.ok) {
        throw new Error(`Exchange rate API returned ${response.status}`);
      }
      const data = await response.json() as { rates: Record<string, number> };
      const filtered: Record<string, number> = {};
      for (const currency of CurrencyService.SUPPORTED_CURRENCIES) {
        if (data.rates[currency] !== undefined) {
          filtered[currency] = data.rates[currency];
        }
      }
      const fetchedAt = Date.now();
      this.cache.set(base, {
        rates: filtered,
        timestamp: fetchedAt,
        fetchedAt,
        source: 'exchangerate-api',
      });
      return filtered;
    } catch (error) {
      logger.warn('Failed to fetch exchange rates, using fallback', { error, base });
      const fallback = this.computeFallbackRates(base);
      const fetchedAt = Date.now();
      this.cache.set(base, {
        rates: fallback,
        timestamp: fetchedAt,
        fetchedAt,
        source: 'fallback',
      });
      return fallback;
    }
  }

  /**
   * Return source and freshness metadata for the currently cached rate set (#1081).
   */
  public getRateMetadata(baseCurrency: string = 'USD'): {
    source: ExchangeRateSource;
    rateTimestamp: string;
    rateAgeMs: number;
    maxAcceptableAgeMs: number;
    isStale: boolean;
  } {
    const base = CurrencyService.assertSupportedCurrency(baseCurrency);
    const entry = this.cache.get(base);
    if (!entry) {
      return {
        source: 'fallback',
        rateTimestamp: new Date().toISOString(),
        rateAgeMs: 0,
        maxAcceptableAgeMs: this.staleThresholdMs,
        isStale: false,
      };
    }
    const rateAgeMs = this.getRateAge(entry.fetchedAt);
    return {
      source: entry.source,
      rateTimestamp: new Date(entry.fetchedAt).toISOString(),
      rateAgeMs,
      maxAcceptableAgeMs: this.staleThresholdMs,
      isStale: this.isRateStale(entry.fetchedAt),
    };
  }

  /**
   * Check if cached rates are stale
   */
  private isRateStale(rateTimestamp: number): boolean {
    return Date.now() - rateTimestamp > this.staleThresholdMs;
  }

  /**
   * Get rate staleness age in milliseconds
   */
  private getRateAge(rateTimestamp: number): number {
    return Date.now() - rateTimestamp;
  }

  private computeFallbackRates(baseCurrency: string): Record<string, number> {
    const base = baseCurrency.toUpperCase();
    const baseRate = this.fallbackRates[base];
    if (!baseRate) {
      return { ...this.fallbackRates };
    }
    const result: Record<string, number> = {};
    for (const currency of CurrencyService.SUPPORTED_CURRENCIES) {
      const rate = this.fallbackRates[currency];
      if (rate !== undefined) {
        result[currency] = rate / baseRate;
      }
    }
    return result;
  }

  public async convert(
    amount: number,
    from: string,
    to: string,
  ): Promise<ConversionResult> {
    const fromCurrency = CurrencyService.assertSupportedCurrency(from);
    const toCurrency = CurrencyService.assertSupportedCurrency(to);

    if (fromCurrency === toCurrency) {
      const fee = this.calculateConversionFee(amount, fromCurrency, toCurrency);
      const now = new Date();
      return {
        amount,
        from: fromCurrency,
        to: toCurrency,
        rate: 1,
        fee,
        total: this.roundAmount(amount + fee, toCurrency),
        timestamp: now,
        rateAge: 0,
        isStale: false,
        source: 'identity',
        rateTimestamp: now.toISOString(),
        maxAcceptableAgeMs: this.staleThresholdMs,
      };
    }

    const rates = await this.getRates(fromCurrency);
    const rate = rates[toCurrency];
    if (!rate) {
      throw new Error(`No exchange rate available for ${fromCurrency} to ${toCurrency}`);
    }

    const cacheEntry = this.cache.get(fromCurrency);
    const rateAge = cacheEntry ? this.getRateAge(cacheEntry.fetchedAt) : 0;
    const isStale = cacheEntry ? this.isRateStale(cacheEntry.fetchedAt) : false;
    const source: ExchangeRateSource = cacheEntry?.source ?? 'fallback';
    const rateTimestamp = new Date(cacheEntry?.fetchedAt ?? Date.now()).toISOString();

    if (isStale) {
      logger.warn('Using stale exchange rate', { 
        from: fromCurrency, 
        to: toCurrency, 
        rateAge,
        staleThreshold: this.staleThresholdMs,
        source,
      });
    }

    const converted = amount * rate;
    const fee = this.calculateConversionFee(amount, fromCurrency, toCurrency);
    const total = this.roundAmount(converted - fee, toCurrency);

    return {
      amount: this.roundAmount(converted, toCurrency),
      from: fromCurrency,
      to: toCurrency,
      rate,
      fee: this.roundAmount(fee, toCurrency),
      total,
      timestamp: new Date(),
      rateAge,
      isStale,
      source,
      rateTimestamp,
      maxAcceptableAgeMs: this.staleThresholdMs,
    };
  }

  public detectCurrency(locale: string): string {
    const localeMap: Record<string, string> = {
      'en-US': 'USD', 'en-GB': 'GBP', 'de-DE': 'EUR', 'fr-FR': 'EUR',
      'ja-JP': 'JPY', 'en-CA': 'CAD', 'en-AU': 'AUD', 'en-NG': 'NGN',
      'sw-KE': 'KES', 'en-KE': 'KES', 'en-ZA': 'ZAR', 'pt-BR': 'BRL',
      'en-IN': 'INR', 'hi-IN': 'INR', 'zh-CN': 'CNY', 'zh-Hans-CN': 'CNY',
    };
    return localeMap[locale] || 'USD';
  }

  public formatAmount(amount: number, currency: string, locale?: string): string {
    const curr = currency.toUpperCase();
    const config = CurrencyService.CURRENCY_CONFIG[curr];
    if (!config) {
      return amount.toFixed(2);
    }
    try {
      return new Intl.NumberFormat(locale || config.locale, {
        style: 'currency',
        currency: curr,
      }).format(amount);
    } catch {
      return `${config.symbol}${amount.toFixed(config.decimals)}`;
    }
  }

  public roundAmount(amount: number, currency: string): number {
    const curr = currency.toUpperCase();
    const config = CurrencyService.CURRENCY_CONFIG[curr];
    const decimals = config?.decimals ?? 2;
    
    // Ensure decimals are within allowed range
    const finalDecimals = Math.min(
      Math.max(decimals, this.roundingPolicy.minDecimals),
      this.roundingPolicy.maxDecimals
    );
    
    const factor = Math.pow(10, finalDecimals);
    
    // Implement deterministic rounding based on policy
    switch (this.roundingPolicy.roundingMode) {
      case 'HALF_UP':
        // Standard banker's rounding: round 0.5 up
        return Math.round(amount * factor) / factor;
      
      case 'DOWN':
        // Always round down (truncate)
        return Math.floor(amount * factor) / factor;
      
      case 'NEAREST':
        // Round to nearest, ties to even (banker's rounding)
        const shifted = amount * factor;
        const rounded = Math.round(shifted);
        return rounded / factor;
      
      default:
        return Math.round(amount * factor) / factor;
    }
  }

  /**
   * Set custom rounding policy
   */
  public setRoundingPolicy(policy: Partial<RoundsPolicy>): void {
    this.roundingPolicy = {
      ...this.roundingPolicy,
      ...policy,
    };
    logger.info('Rounding policy updated', { policy: this.roundingPolicy });
  }

  /**
   * Get current rounding policy
   */
  public getRoundingPolicy(): RoundsPolicy {
    return { ...this.roundingPolicy };
  }

  /**
   * Set staleness threshold
   */
  public setStaleThreshold(thresholdMs: number): void {
    if (thresholdMs < 0) {
      throw new Error('Staleness threshold must be non-negative');
    }
    (this as any).staleThresholdMs = thresholdMs;
    logger.info('Staleness threshold updated', { thresholdMs });
  }

  /**
   * Get staleness threshold
   */
  public getStaleThreshold(): number {
    return this.staleThresholdMs;
  }

  public calculateConversionFee(amount: number, from: string, to: string): number {
    const fromCurrency = from.toUpperCase();
    const toCurrency = to.toUpperCase();
    if (fromCurrency === toCurrency) {
      return 0;
    }
    return this.roundAmount(amount * this.feeRate, toCurrency);
  }

  public clearCache(): void {
    this.cache.clear();
  }
}

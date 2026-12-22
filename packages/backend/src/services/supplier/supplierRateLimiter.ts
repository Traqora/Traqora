/**
 * Outbound throttle for a flight supplier account (#1046).
 *
 * Every supplier call takes a slot first. The limiter enforces:
 *   - bounded concurrency (`maxConcurrent`)
 *   - a start rate (`maxRequestsPerSecond`), spaced evenly so bursts are smoothed
 *   - a bounded FIFO queue (`maxQueue`); excess calls are rejected immediately
 *     instead of piling up in memory
 *   - a shared cooldown: after the supplier answers 429, nothing is sent until
 *     its `Retry-After` has passed
 *
 * State is per process. With N backend instances the account sees up to N times
 * these limits, so size them as quota / instances.
 */

import { SupplierError } from './supplierErrors';

export interface SupplierRateLimiterOptions {
  maxConcurrent?: number;
  maxQueue?: number;
  maxRequestsPerSecond?: number;
}

export const DEFAULT_RATE_LIMITER_OPTIONS = {
  maxConcurrent: 5,
  maxQueue: 50,
  maxRequestsPerSecond: 10,
};

/** Used when a 429 carries no usable Retry-After. */
const DEFAULT_COOLDOWN_MS = 1_000;
/** A hostile or broken Retry-After must not disable the supplier indefinitely. */
const MAX_COOLDOWN_MS = 60_000;

interface Waiter {
  grant: () => void;
}

export class SupplierRateLimiter {
  private readonly maxConcurrent: number;
  private readonly maxQueue: number;
  private readonly minIntervalMs: number;

  private active = 0;
  private nextStartAt = 0;
  private cooldownUntil = 0;
  private readonly queue: Waiter[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(options: SupplierRateLimiterOptions = {}) {
    const defaults = DEFAULT_RATE_LIMITER_OPTIONS;
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? defaults.maxConcurrent);
    this.maxQueue = Math.max(0, options.maxQueue ?? defaults.maxQueue);
    this.minIntervalMs = 1000 / (options.maxRequestsPerSecond ?? defaults.maxRequestsPerSecond);
  }

  /**
   * Runs `fn` once a slot is free.
   *
   * Rejects without calling `fn` when the queue is full, or with
   * `signal.reason` when `signal` aborts while waiting.
   */
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.acquire(signal);
    try {
      return await fn();
    } finally {
      this.active--;
      this.drain();
    }
  }

  /** Stops new calls after a 429. Extends, never shortens, a running cooldown. */
  coolDown(retryAfterMs = DEFAULT_COOLDOWN_MS): void {
    const until = Date.now() + Math.min(Math.max(retryAfterMs, 0), MAX_COOLDOWN_MS);
    this.cooldownUntil = Math.max(this.cooldownUntil, until);
  }

  cooldownRemainingMs(): number {
    return Math.max(0, this.cooldownUntil - Date.now());
  }

  getStatus() {
    return {
      active: this.active,
      queued: this.queue.length,
      cooldownRemainingMs: this.cooldownRemainingMs(),
    };
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);

    if (this.queue.length === 0 && this.canStart()) {
      this.start();
      return Promise.resolve();
    }

    if (this.queue.length >= this.maxQueue) {
      return Promise.reject(
        new SupplierError('SUPPLIER_RATE_LIMITED', {
          retryAfterMs: this.cooldownRemainingMs() || DEFAULT_COOLDOWN_MS,
        }),
      );
    }

    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const index = this.queue.indexOf(waiter);
        if (index !== -1) this.queue.splice(index, 1);
        reject(signal?.reason);
      };
      const waiter: Waiter = {
        grant: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiter);
      this.drain();
    });
  }

  private canStart(): boolean {
    return this.active < this.maxConcurrent && this.startDelayMs() === 0;
  }

  private startDelayMs(): number {
    return Math.max(0, Math.ceil(Math.max(this.nextStartAt, this.cooldownUntil) - Date.now()));
  }

  private start(): void {
    this.active++;
    this.nextStartAt = Math.max(Date.now(), this.nextStartAt) + this.minIntervalMs;
  }

  private drain(): void {
    while (this.queue.length > 0 && this.canStart()) {
      this.start();
      this.queue.shift()?.grant();
    }

    // At the concurrency limit the next release drains the queue; otherwise only
    // the clock is holding it back.
    if (this.queue.length > 0 && this.active < this.maxConcurrent && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.drain();
      }, this.startDelayMs());
    }
  }
}

const sharedLimiters = new Map<string, SupplierRateLimiter>();

/**
 * One limiter per supplier account, so separate clients in this process (search
 * API, cache warming job) draw on the same budget. The first caller's options win.
 */
export function getSharedSupplierRateLimiter(
  accountKey: string,
  options: SupplierRateLimiterOptions = {},
): SupplierRateLimiter {
  let limiter = sharedLimiters.get(accountKey);
  if (!limiter) {
    limiter = new SupplierRateLimiter(options);
    sharedLimiters.set(accountKey, limiter);
  }
  return limiter;
}

/** Test seam. */
export function resetSharedSupplierRateLimiters(): void {
  sharedLimiters.clear();
}

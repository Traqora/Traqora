/**
 * Runs one logical supplier operation under a deadline, with cancellation,
 * throttling and bounded retries (#1044, #1045, #1046).
 *
 *   deadline  - one budget for the whole operation: queueing, every attempt and
 *               the backoff between them
 *   cancel    - aborting `signal` (client disconnected) drops the operation from
 *               the queue, aborts the in-flight call and prevents further retries
 *   retry     - only operations declared `idempotent`, only transient failures,
 *               at most `maxRetries` times, and never when the wait would outlive
 *               the deadline
 *
 * Always rejects with a SupplierError.
 */

import { logger } from '../../utils/logger';
import { recordSupplierAttempt } from '../metrics';
import { SupplierError, toSupplierError } from './supplierErrors';
import { SupplierRateLimiter } from './supplierRateLimiter';

/** Upper bound on retries regardless of configuration. */
export const MAX_SUPPLIER_RETRIES = 5;

export interface SupplierRetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: boolean;
}

export interface SupplierRequestOptions {
  supplier: string;
  operation: string;
  /** Reads and token requests are safe to repeat; anything that books or pays is not. */
  idempotent: boolean;
  deadlineMs: number;
  retry: SupplierRetryPolicy;
  limiter: SupplierRateLimiter;
  /** Aborted when the caller no longer wants the result. */
  signal?: AbortSignal;
}

/** Rejects with `signal.reason` as soon as the signal aborts. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      promise.catch(() => undefined);
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  let timer: NodeJS.Timeout;
  return abortable(
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
    signal,
  ).finally(() => clearTimeout(timer));
}

function retryDelayMs(retryIndex: number, error: SupplierError, policy: SupplierRetryPolicy): number {
  const backoff = Math.min(policy.baseDelayMs * 2 ** retryIndex, policy.maxDelayMs);
  // Equal jitter: spreads instances out while keeping at least half the backoff.
  const jittered = policy.jitter ? backoff / 2 + Math.random() * (backoff / 2) : backoff;
  return Math.ceil(Math.max(jittered, error.retryAfterMs ?? 0));
}

export async function runSupplierRequest<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: SupplierRequestOptions,
): Promise<T> {
  const { supplier, operation, limiter, retry } = options;
  const maxRetries = options.idempotent
    ? Math.min(Math.max(0, retry.maxRetries), MAX_SUPPLIER_RETRIES)
    : 0;

  const controller = new AbortController();
  const { signal } = controller;
  const deadlineAt = Date.now() + options.deadlineMs;
  let attempts = 0;

  const fail = (error: SupplierError): SupplierError => {
    error.context.operation ??= operation;
    error.context.attempts = attempts;
    return error;
  };

  const onCallerAbort = () => controller.abort(new SupplierError('SUPPLIER_REQUEST_CANCELLED'));
  if (options.signal?.aborted) onCallerAbort();
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });
  const deadlineTimer = setTimeout(
    () => controller.abort(new SupplierError('SUPPLIER_TIMEOUT')),
    options.deadlineMs,
  );

  const attempt = async (): Promise<T> => {
    attempts++;
    try {
      const result = await abortable(fn(signal), signal);
      recordSupplierAttempt(supplier, operation, 'success');
      return result;
    } catch (cause) {
      // Once aborted, the abort reason is the truth; axios only reports "canceled".
      const error = signal.aborted ? (signal.reason as SupplierError) : toSupplierError(cause, operation);
      recordSupplierAttempt(supplier, operation, error.code);
      if (error.context.supplierStatus === 429) limiter.coolDown(error.retryAfterMs);
      throw error;
    }
  };

  try {
    for (let retryIndex = 0; ; retryIndex++) {
      // Waiting out a cooldown that outlasts the deadline only holds a queue slot.
      const cooldownMs = limiter.cooldownRemainingMs();
      if (!signal.aborted && Date.now() + cooldownMs > deadlineAt) {
        throw new SupplierError('SUPPLIER_RATE_LIMITED', { retryAfterMs: cooldownMs });
      }

      try {
        const result = await limiter.run(attempt, signal);
        if (attempts > 1) {
          logger.info('Supplier request succeeded after retry', { supplier, operation, attempts });
        }
        return result;
      } catch (cause) {
        const error = toSupplierError(cause, operation);
        // A full queue is our own back-pressure; retrying would defeat it.
        const reachedSupplier = attempts > retryIndex;
        if (signal.aborted || !reachedSupplier || !error.retryable || retryIndex >= maxRetries) {
          throw error;
        }

        const delayMs = retryDelayMs(retryIndex, error, retry);
        if (Date.now() + delayMs >= deadlineAt) throw error;

        logger.warn('Retrying supplier request', {
          supplier,
          operation,
          attempt: attempts,
          maxAttempts: maxRetries + 1,
          delayMs,
          code: error.code,
          supplierStatus: error.context.supplierStatus,
        });
        await delay(delayMs, signal);
      }
    }
  } catch (cause) {
    const error = toSupplierError(cause, operation);
    // The deadline passed while we were still queueing: our throttle, not the supplier.
    throw fail(
      error.code === 'SUPPLIER_TIMEOUT' && attempts === 0
        ? new SupplierError('SUPPLIER_RATE_LIMITED', { retryAfterMs: limiter.cooldownRemainingMs() || undefined })
        : error,
    );
  } finally {
    clearTimeout(deadlineTimer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}

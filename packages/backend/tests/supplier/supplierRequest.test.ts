import { supplierAttemptsTotal } from '../../src/services/metrics';
import { SupplierRateLimiter } from '../../src/services/supplier/supplierRateLimiter';
import { runSupplierRequest, SupplierRequestOptions } from '../../src/services/supplier/supplierRequest';

jest.mock('../../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const http = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`status ${status}`), { response: { status, headers } });
const hang = () => new Promise<never>(() => undefined);

const options = (overrides: Partial<SupplierRequestOptions> = {}): SupplierRequestOptions => ({
  supplier: 'test',
  operation: 'search',
  idempotent: true,
  deadlineMs: 10_000,
  retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 1000, jitter: false },
  limiter: new SupplierRateLimiter({ maxRequestsPerSecond: 1_000_000 }),
  ...overrides,
});

/** Runs to completion on fake time and reports how long it took. */
async function settle<T>(promise: Promise<T>) {
  const startedAt = Date.now();
  let elapsedMs = 0;
  const outcome = promise
    .then((value) => ({ value, error: undefined as any }), (error) => ({ value: undefined, error }))
    .finally(() => {
      elapsedMs = Date.now() - startedAt;
    });
  await jest.advanceTimersByTimeAsync(120_000);
  return { ...(await outcome), elapsedMs };
}

describe('runSupplierRequest', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    supplierAttemptsTotal.reset();
  });
  afterEach(() => jest.useRealTimers());

  describe('retries (#1044)', () => {
    it('retries a transient failure and records every attempt', async () => {
      const fn = jest.fn().mockRejectedValueOnce(http(503)).mockResolvedValueOnce('ok');
      const { value } = await settle(runSupplierRequest(fn, options()));

      expect(value).toBe('ok');
      expect(fn).toHaveBeenCalledTimes(2);
      const { values } = await supplierAttemptsTotal.get();
      expect(values.map((v) => [v.labels.outcome, v.value])).toEqual([
        ['SUPPLIER_UNAVAILABLE', 1],
        ['success', 1],
      ]);
    });

    it('stops after maxRetries and reports the attempt count', async () => {
      const fn = jest.fn().mockRejectedValue(http(503));
      const { error } = await settle(runSupplierRequest(fn, options()));

      expect(fn).toHaveBeenCalledTimes(3);
      expect(error).toMatchObject({
        code: 'SUPPLIER_UNAVAILABLE',
        context: { operation: 'search', supplierStatus: 503, attempts: 3 },
      });
    });

    it('caps retries whatever the configuration says', async () => {
      const fn = jest.fn().mockRejectedValue(http(503));
      const retry = { maxRetries: 1000, baseDelayMs: 1, maxDelayMs: 1, jitter: false };
      await settle(runSupplierRequest(fn, options({ retry })));
      expect(fn).toHaveBeenCalledTimes(6);
    });

    it.each([400, 401, 404])('does not retry HTTP %s', async (status) => {
      const fn = jest.fn().mockRejectedValue(http(status));
      await settle(runSupplierRequest(fn, options()));
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('never retries a non-idempotent operation', async () => {
      const fn = jest.fn().mockRejectedValue(http(503));
      await settle(runSupplierRequest(fn, options({ idempotent: false })));
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  describe('deadline and cancellation (#1045)', () => {
    it('aborts a hanging call at the deadline', async () => {
      let seen: AbortSignal | undefined;
      const fn = jest.fn((signal: AbortSignal) => {
        seen = signal;
        return hang();
      });
      const { error, elapsedMs } = await settle(runSupplierRequest(fn, options({ deadlineMs: 500 })));

      expect(error).toMatchObject({ code: 'SUPPLIER_TIMEOUT', context: { attempts: 1 } });
      expect(elapsedMs).toBe(500);
      expect(seen?.aborted).toBe(true);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('does not start a backoff that would outlive the deadline', async () => {
      const fn = jest.fn().mockRejectedValue(http(503));
      const { error, elapsedMs } = await settle(runSupplierRequest(fn, options({ deadlineMs: 50 })));

      expect(error.code).toBe('SUPPLIER_UNAVAILABLE');
      expect(elapsedMs).toBe(0);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('aborts the in-flight call when the caller goes away', async () => {
      const caller = new AbortController();
      let seen: AbortSignal | undefined;
      const run = runSupplierRequest((signal) => {
        seen = signal;
        return hang();
      }, options({ signal: caller.signal }));
      setTimeout(() => caller.abort(), 100);

      const { error, elapsedMs } = await settle(run);
      expect(error.code).toBe('SUPPLIER_REQUEST_CANCELLED');
      expect(elapsedMs).toBe(100);
      expect(seen?.aborted).toBe(true);
    });

    it('does not retry after a cancellation during backoff', async () => {
      const caller = new AbortController();
      const fn = jest.fn().mockRejectedValue(http(503));
      const run = runSupplierRequest(fn, options({ signal: caller.signal }));
      setTimeout(() => caller.abort(), 50);

      const { error } = await settle(run);
      expect(error.code).toBe('SUPPLIER_REQUEST_CANCELLED');
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('makes no call when already cancelled', async () => {
      const fn = jest.fn();
      const { error } = await settle(runSupplierRequest(fn, options({ signal: AbortSignal.abort() })));
      expect(error.code).toBe('SUPPLIER_REQUEST_CANCELLED');
      expect(fn).not.toHaveBeenCalled();
    });

    it('leaves no timers behind', async () => {
      await runSupplierRequest(async () => 'ok', options());
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('rate limits (#1046)', () => {
    it('waits for Retry-After before retrying a 429', async () => {
      const fn = jest.fn().mockRejectedValueOnce(http(429, { 'retry-after': '3' })).mockResolvedValueOnce('ok');
      const { value, elapsedMs } = await settle(runSupplierRequest(fn, options()));
      expect(value).toBe('ok');
      expect(elapsedMs).toBeGreaterThanOrEqual(3000);
    });

    it('fails fast for everyone while the cooldown outlasts the deadline', async () => {
      const limiter = new SupplierRateLimiter({ maxRequestsPerSecond: 1_000_000 });
      const limited = jest.fn().mockRejectedValue(http(429, { 'retry-after': '30' }));
      const first = runSupplierRequest(limited, options({ limiter })).catch((e) => e);
      expect(await first).toMatchObject({ code: 'SUPPLIER_RATE_LIMITED', retryAfterMs: 30_000 });
      expect(limited).toHaveBeenCalledTimes(1);

      const fn = jest.fn();
      const second = await runSupplierRequest(fn, options({ limiter })).catch((e) => e);
      expect(second.code).toBe('SUPPLIER_RATE_LIMITED');
      expect(fn).not.toHaveBeenCalled();
    });

    it('reports our own back-pressure as rate limited, not as a supplier timeout', async () => {
      const limiter = new SupplierRateLimiter({ maxConcurrent: 1, maxRequestsPerSecond: 1_000_000 });
      const blocker = runSupplierRequest(hang, options({ limiter }));
      const fn = jest.fn();
      const queued = runSupplierRequest(fn, options({ limiter, deadlineMs: 100 }));

      const [first, second] = await Promise.all([settle(blocker), queued.catch((e) => e)]);
      expect(second).toMatchObject({ code: 'SUPPLIER_RATE_LIMITED', context: { attempts: 0 } });
      expect(fn).not.toHaveBeenCalled();
      expect(first.error.code).toBe('SUPPLIER_TIMEOUT');
    });
  });
});

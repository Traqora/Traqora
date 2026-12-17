import { getSharedSupplierRateLimiter, SupplierRateLimiter } from '../../src/services/supplier/supplierRateLimiter';

const FAST = { maxRequestsPerSecond: 1_000_000 };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('SupplierRateLimiter (#1046)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('never exceeds maxConcurrent and drains in order', async () => {
    const limiter = new SupplierRateLimiter({ ...FAST, maxConcurrent: 2 });
    const started: number[] = [];
    const gates = [0, 1, 2, 3].map(deferred);
    const runs = gates.map((gate, i) =>
      limiter.run(() => {
        started.push(i);
        return gate.promise;
      }),
    );

    await jest.advanceTimersByTimeAsync(5);
    expect(started).toEqual([0, 1]);
    expect(limiter.getStatus()).toMatchObject({ active: 2, queued: 2 });

    gates[0].resolve();
    await jest.advanceTimersByTimeAsync(5);
    expect(started).toEqual([0, 1, 2]);

    gates.forEach((gate) => gate.resolve());
    await jest.advanceTimersByTimeAsync(5);
    await Promise.all(runs);
    expect(limiter.getStatus()).toMatchObject({ active: 0, queued: 0 });
  });

  it('spaces request starts to the configured rate', async () => {
    const limiter = new SupplierRateLimiter({ maxConcurrent: 10, maxRequestsPerSecond: 10 });
    const startedAt: number[] = [];
    const origin = Date.now();
    const runs = [1, 2, 3].map(() => limiter.run(async () => void startedAt.push(Date.now() - origin)));

    await jest.advanceTimersByTimeAsync(300);
    await Promise.all(runs);
    expect(startedAt).toEqual([0, 100, 200]);
  });

  it('rejects instead of queueing without bound', async () => {
    const limiter = new SupplierRateLimiter({ ...FAST, maxConcurrent: 1, maxQueue: 0 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const fn = jest.fn();

    await expect(limiter.run(fn)).rejects.toMatchObject({ code: 'SUPPLIER_RATE_LIMITED' });
    expect(fn).not.toHaveBeenCalled();
    gate.resolve();
    await first;
  });

  it('holds requests until a cooldown has passed', async () => {
    const limiter = new SupplierRateLimiter(FAST);
    limiter.coolDown(2000);
    limiter.coolDown(500);
    const fn = jest.fn().mockResolvedValue('ok');
    const run = limiter.run(fn);

    await jest.advanceTimersByTimeAsync(1900);
    expect(fn).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(200);
    await expect(run).resolves.toBe('ok');
  });

  it('caps an absurd Retry-After', () => {
    const limiter = new SupplierRateLimiter(FAST);
    limiter.coolDown(86_400_000);
    expect(limiter.cooldownRemainingMs()).toBe(60_000);
  });

  it('removes an aborted waiter from the queue', async () => {
    const limiter = new SupplierRateLimiter({ ...FAST, maxConcurrent: 1 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const controller = new AbortController();
    const fn = jest.fn();
    const waiting = limiter.run(fn, controller.signal);

    controller.abort(new Error('gone'));
    await expect(waiting).rejects.toThrow('gone');
    expect(limiter.getStatus().queued).toBe(0);
    gate.resolve();
    await first;
    expect(fn).not.toHaveBeenCalled();
  });

  it('releases the slot when the request fails', async () => {
    const limiter = new SupplierRateLimiter({ ...FAST, maxConcurrent: 1 });
    await expect(limiter.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(limiter.getStatus().active).toBe(0);
  });

  it('shares one limiter per account', () => {
    expect(getSharedSupplierRateLimiter('a')).toBe(getSharedSupplierRateLimiter('a'));
    expect(getSharedSupplierRateLimiter('a')).not.toBe(getSharedSupplierRateLimiter('b'));
  });
});

import axios, { AxiosInstance } from 'axios';
import { AmadeusAnalyticsClient } from '../../src/services/amadeus/amadeusClient';

jest.mock('../../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
import { logger } from '../../src/utils/logger';

const search = {
  originLocationCode: 'LHR',
  destinationLocationCode: 'JFK',
  departureDate: '2026-12-01',
  adults: 1,
};
const http = (status: number) => Object.assign(new Error(`status ${status}`), { response: { status, headers: {} } });

describe('AmadeusAnalyticsClient resilience', () => {
  let get: jest.Mock;
  let post: jest.SpyInstance;

  const makeClient = (overrides = {}) =>
    new AmadeusAnalyticsClient({
      clientId: 'id',
      clientSecret: 'top-secret',
      retryOptions: { retries: 0 },
      circuitBreakerThreshold: 2,
      ...overrides,
    });

  beforeEach(() => {
    get = jest.fn().mockResolvedValue({ data: { data: [] } });
    jest.spyOn(axios, 'create').mockReturnValue({
      get,
      interceptors: { response: { use: jest.fn() } },
    } as unknown as AxiosInstance);
    post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 't', expires_in: 3600 } });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('shares one token request between concurrent searches', async () => {
    const client = makeClient();
    await Promise.all([client.searchFlights(search), client.searchFlights(search)]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('cancelling one caller does not break the shared token request', async () => {
    let issueToken!: (value: unknown) => void;
    post.mockReturnValue(new Promise((resolve) => (issueToken = resolve)));
    const client = makeClient();
    const caller = new AbortController();
    const cancelled = client.searchFlights(search, { signal: caller.signal });
    const kept = client.searchFlights(search);

    caller.abort();
    await expect(cancelled).rejects.toMatchObject({ code: 'SUPPLIER_REQUEST_CANCELLED' });
    issueToken({ data: { access_token: 't', expires_in: 3600 } });
    await expect(kept).resolves.toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('opens the breaker on outages and then stops calling the supplier', async () => {
    get.mockRejectedValue(http(503));
    const client = makeClient({ circuitBreakerResetTimeout: 50 });
    for (let i = 0; i < 2; i++) await client.searchFlights(search).catch(() => undefined);

    const error = await client.searchFlights(search).catch((e) => e);
    expect(error).toMatchObject({ code: 'SUPPLIER_UNAVAILABLE', context: { attempts: 0 } });
    expect(error.retryAfterMs).toBeGreaterThan(0);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps the breaker closed for invalid requests and cancellations', async () => {
    const client = makeClient({ circuitBreakerThreshold: 1 });
    await client.authenticate();

    get.mockRejectedValueOnce(http(400));
    await expect(client.searchFlights(search)).rejects.toMatchObject({ code: 'SUPPLIER_INVALID_REQUEST' });

    get.mockReturnValueOnce(new Promise(() => undefined));
    const caller = new AbortController();
    const run = client.searchFlights(search, { signal: caller.signal });
    setTimeout(() => caller.abort(), 5);
    await expect(run).rejects.toMatchObject({ code: 'SUPPLIER_REQUEST_CANCELLED' });

    expect(client.getCircuitBreakerStatus().state).toBe('CLOSED');
  });

  it('reports a rejected token request as an outage and logs no credentials', async () => {
    post.mockRejectedValue(
      Object.assign(http(400), { config: { data: 'client_secret=top-secret' } }),
    );
    await expect(makeClient().searchFlights(search)).rejects.toMatchObject({
      code: 'SUPPLIER_UNAVAILABLE',
      retryable: false,
    });
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toContain('top-secret');
  });
});

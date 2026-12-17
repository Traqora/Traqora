import express from 'express';
import http from 'http';
import { AddressInfo } from 'net';
import request from 'supertest';
import { createFlightRoutes } from '../../src/api/routes/flights';
import { InMemorySearchCache } from '../../src/cache/searchCache';
import { FlightRepository } from '../../src/repositories/flightRepository';
import { FailoverFlightDataProvider } from '../../src/services/failoverFlightDataProvider';
import { FlightSearchService } from '../../src/services/flightSearchService';
import { SupplierError, SupplierErrorCode } from '../../src/services/supplier/supplierErrors';
import { errorHandler } from '../../src/utils/errorHandler';

const URL = '/api/v1/flights/search?from=JFK&to=LAX&date=2026-12-30&passengers=1';

/** Real search service and error handler over a failing repository and a stub supplier. */
function buildApp(supplierSearch: jest.Mock) {
  const provider = new FailoverFlightDataProvider([
    {
      name: 'offchain-repository',
      provider: { search: jest.fn().mockRejectedValue(new Error('connect 10.0.0.5:5432 refused')) },
    },
    { name: 'amadeus', provider: { search: supplierSearch } },
  ]);
  const service = new FlightSearchService(
    {} as FlightRepository,
    new InMemorySearchCache('supplier-errors'),
    0,
    provider,
    { getStates: async () => ({}) },
    0.1,
  );
  const app = express();
  app.use('/api/v1/flights', createFlightRoutes(service));
  app.use(errorHandler);
  return app;
}

describe('GET /api/v1/flights/search supplier failures (#1043, #1045)', () => {
  it('returns results when the supplier answers', async () => {
    const res = await request(buildApp(jest.fn().mockResolvedValue([]))).get(URL);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it.each<[SupplierErrorCode, number, boolean]>([
    ['SUPPLIER_TIMEOUT', 504, true],
    ['SUPPLIER_RATE_LIMITED', 503, true],
    ['SUPPLIER_INVALID_REQUEST', 422, false],
    ['SUPPLIER_UNAVAILABLE', 503, true],
  ])('maps %s to HTTP %s without internals', async (code, status, retryable) => {
    const failure = new SupplierError(code, { context: { supplierStatus: 418 } });
    const res = await request(buildApp(jest.fn().mockRejectedValue(failure))).get(URL);

    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ code, status, retryable });
    expect(res.body.title).not.toBe('Internal Server Error');
    expect(JSON.stringify(res.body)).not.toMatch(/amadeus|offchain-repository|10\.0\.0\.5|418/);
  });

  it('sends Retry-After when the supplier is rate limited', async () => {
    const failure = new SupplierError('SUPPLIER_RATE_LIMITED', { retryAfterMs: 2500 });
    const res = await request(buildApp(jest.fn().mockRejectedValue(failure))).get(URL);
    expect(res.headers['retry-after']).toBe('3');
  });

  it('still answers 400 for an invalid cursor', async () => {
    const res = await request(buildApp(jest.fn())).get(`${URL}&cursor=not-a-cursor`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('aborts the supplier call when the client disconnects', async () => {
    let started!: () => void;
    let aborted!: () => void;
    const onStarted = new Promise<void>((resolve) => (started = resolve));
    const onAborted = new Promise<void>((resolve) => (aborted = resolve));
    const supplierSearch = jest.fn((_criteria, _pagination, { signal }: { signal: AbortSignal }) => {
      started();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted();
          reject(new Error('aborted'));
        });
      });
    });

    const server = http.createServer(buildApp(supplierSearch as unknown as jest.Mock)).listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      const req = http.get({ port, path: URL });
      req.on('error', () => undefined);
      await onStarted;
      req.destroy();
      await onAborted;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

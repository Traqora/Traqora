import express from 'express';
import request from 'supertest';
import { createFlightRoutes } from '../../src/api/routes/flights';
import { FlightSearchService } from '../../src/services/flightSearchService';
import { SearchJobService } from '../../src/services/searchJobService';
import { InMemoryFlightRepository } from '../../src/repositories/flightRepository';
import { InMemorySearchCache } from '../../src/cache/searchCache';
import { Flight } from '../../src/types/flight';
import { errorHandler } from '../../src/utils/errorHandler';

const seed: Flight[] = [
  { id: 'T-1', from: 'JFK', to: 'LAX', date: '2026-05-01', departure_time: '2026-05-01T09:00:00.000Z', airline: 'AA', stops: 0, duration: 300, price: 200, rating: 4.0, available_seats: 5, class: 'economy' },
  { id: 'T-2', from: 'JFK', to: 'LAX', date: '2026-05-01', departure_time: '2026-05-01T10:00:00.000Z', airline: 'DL', stops: 0, duration: 320, price: 180, rating: 4.2, available_seats: 5, class: 'economy' },
  { id: 'T-3', from: 'JFK', to: 'LAX', date: '2026-05-01', departure_time: '2026-05-01T11:00:00.000Z', airline: 'UA', stops: 1, duration: 340, price: 250, rating: 4.5, available_seats: 5, class: 'economy' },
  { id: 'T-4', from: 'JFK', to: 'LAX', date: '2026-05-01', departure_time: '2026-05-01T12:00:00.000Z', airline: 'AA', stops: 0, duration: 310, price: 220, rating: 4.1, available_seats: 5, class: 'economy' },
  { id: 'T-5', from: 'JFK', to: 'LAX', date: '2026-05-01', departure_time: '2026-05-01T13:00:00.000Z', airline: 'DL', stops: 0, duration: 330, price: 190, rating: 4.3, available_seats: 5, class: 'economy' },
  { id: 'R-1', from: 'LAX', to: 'JFK', date: '2026-05-08', departure_time: '2026-05-08T09:00:00.000Z', airline: 'AA', stops: 0, duration: 300, price: 210, rating: 4.0, available_seats: 5, class: 'economy' },
  { id: 'R-2', from: 'LAX', to: 'JFK', date: '2026-05-08', departure_time: '2026-05-08T10:00:00.000Z', airline: 'DL', stops: 0, duration: 320, price: 190, rating: 4.2, available_seats: 5, class: 'economy' },
];

const buildApp = () => {
  const repository = new InMemoryFlightRepository(seed);
  const service = new FlightSearchService(repository, new InMemorySearchCache(), 300);
  const jobs = new SearchJobService(service);
  const app = express()
    .use(express.json())
    .use('/flights', createFlightRoutes(service, undefined, undefined, jobs))
    .use(errorHandler);
  return { app, repository, jobs };
};

const body = {
  from: 'JFK',
  to: 'LAX',
  date: '2026-05-01',
  passengers: 1,
  class: 'economy',
};

const waitForJob = async (app: express.Express, id: string) => {
  for (let i = 0; i < 100; i++) {
    const res = await request(app).get(`/flights/search/jobs/${id}`);
    if (['completed', 'failed', 'cancelled'].includes(res.body?.data?.status)) return res.body.data;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('job did not finish');
};

describe('POST /search/one-way', () => {
  it('returns one-way search results', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/one-way').send(body);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0].pricing.usd).toBeDefined();
  });

  it('rejects invalid bodies', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/one-way').send({ from: 'JFK' });
    expect(res.status).toBe(400);
  });
});

describe('POST /search/round-trip', () => {
  const roundTripBody = {
    ...body,
    returnDate: '2026-05-08',
    tripType: 'round_trip',
    page_size: 1,
  };

  it('returns separately bounded outbound and inbound pages', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/round-trip').send(roundTripBody);

    expect(res.status).toBe(200);
    expect(res.body.outbound.data).toHaveLength(1);
    expect(res.body.outbound.data[0].from).toBe('JFK');
    expect(res.body.outbound.data[0].to).toBe('LAX');
    expect(res.body.outbound.data[0].date).toBe('2026-05-01');
    expect(res.body.inbound.data).toHaveLength(1);
    expect(res.body.inbound.data[0].from).toBe('LAX');
    expect(res.body.inbound.data[0].to).toBe('JFK');
    expect(res.body.inbound.data[0].date).toBe('2026-05-08');
    expect(res.body.outbound.pagination.has_more).toBe(true);
    expect(res.body.inbound.pagination.has_more).toBe(true);
    expect(res.body.outbound.pagination.next_cursor).not.toBe(
      res.body.inbound.pagination.next_cursor,
    );
  });

  it.each([
    ['missing return date', { returnDate: undefined }],
    ['return date on outbound date', { returnDate: '2026-05-01' }],
    ['return date before outbound date', { returnDate: '2026-04-30' }],
    ['invalid outbound calendar date', { date: '2026-02-30' }],
    ['invalid calendar date', { returnDate: '2026-02-30' }],
    ['same origin and destination', { to: 'JFK' }],
    ['conflicting route aliases', { origin: 'BOS', destination: 'LAX' }],
    ['wrong trip type', { tripType: 'one_way' }],
    ['oversized per-leg page', { page_size: 101 }],
    ['shared cursor', { cursor: 'not-a-per-leg-cursor' }],
    ['inverted price band', { price_min: 300, price_max: 100 }],
  ])('rejects %s before searching', async (_label, overrides) => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/flights/search/round-trip')
      .send({ ...roundTripBody, ...overrides });

    expect(res.status).toBe(400);
  });
});

describe('search jobs', () => {
  it('runs a job to completion and returns results', async () => {
    const { app } = buildApp();
    const created = await request(app).post('/flights/search/jobs').send(body);
    expect(created.status).toBe(202);
    const jobId = created.body.data.id;

    const done = await waitForJob(app, jobId);
    expect(done.status).toBe('completed');
    expect(done.result.data.length).toBe(5);
    expect(done.events.some((e: any) => e.type === 'progress')).toBe(true);
  });

  it('streams progress over SSE', async () => {
    const { app } = buildApp();
    const created = await request(app).post('/flights/search/jobs').send(body);
    const jobId = created.body.data.id;

    const res = await request(app)
      .get(`/flights/search/jobs/${jobId}/events`)
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c) => (data += c));
        r.on('end', () => cb(null, data));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.body).toContain('event: result');
    expect(res.body).toContain('provider_search');
  });

  it('cancels a queued/running job', async () => {
    const { app, jobs } = buildApp();
    const created = await request(app).post('/flights/search/jobs').send(body);
    const jobId = created.body.data.id;
    const cancel = await request(app).post(`/flights/search/jobs/${jobId}/cancel`);
    expect(cancel.status).toBe(200);
    expect(['cancelled', 'completed']).toContain(cancel.body.data.status);
    jobs.dispose();
  });

  it('hides jobs from other owners', async () => {
    const { app, jobs } = buildApp();
    const job = jobs.startJob(
      { ...body, sortBy: 'price', pageSize: 20 } as any,
      'owner-a',
    );
    const res = await request(app).get(`/flights/search/jobs/${job.id}`);
    expect(res.status).toBe(404);
    jobs.dispose();
  });
});

describe('stable keyset pagination', () => {
  it('pages through all results without duplicates or gaps', async () => {
    const { app } = buildApp();
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await request(app)
        .get('/flights/search')
        .query({ ...body, sort: 'price', sort_order: 'asc', page_size: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      seen.push(...res.body.data.map((f: any) => f.id));
      cursor = res.body.pagination.next_cursor ?? undefined;
      if (!res.body.pagination.has_more) break;
    }
    expect(seen).toEqual(['T-2', 'T-5', 'T-1', 'T-4', 'T-3']);
  });

  it('rejects a cursor issued for a different sort', async () => {
    const { app } = buildApp();
    const first = await request(app).get('/flights/search').query({ ...body, sort: 'price', page_size: 1 });
    const cursor = first.body.pagination.next_cursor;
    const res = await request(app).get('/flights/search').query({ ...body, sort: 'duration', page_size: 1, cursor });
    expect(res.status).toBe(400);
  });
});

describe('unsupported search combinations', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['round-trip tripType', { tripType: 'round_trip' }],
    ['multi-city tripType', { tripType: 'multi_city' }],
    ['returnDate', { returnDate: '2026-05-10' }],
    ['inverted price band', { price_min: 300, price_max: 100 }],
    ['malformed airline code', { airlines: ['TOOLONG'] }],
  ];

  it.each(cases)('POST /search/one-way rejects %s with a clear 400', async (_label, extra) => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/one-way').send({ ...body, ...extra });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_SEARCH_COMBINATION');
    expect(res.body.details.violations.length).toBeGreaterThan(0);
  });

  it.each(cases)('POST /search/jobs rejects %s with a clear 400', async (_label, extra) => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/jobs').send({ ...body, ...extra });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_SEARCH_COMBINATION');
  });

  it('GET /search rejects tripType=round_trip', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/flights/search').query({ ...body, tripType: 'round_trip' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_SEARCH_COMBINATION');
  });

  it('accepts explicit tripType=one_way', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/one-way').send({ ...body, tripType: 'one_way' });
    expect(res.status).toBe(200);
  });

  it('rejects out-of-range stops values at the schema layer', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/flights/search/one-way').send({ ...body, stops: [5] });
    expect(res.status).toBe(400);
  });

  it('GET /search rejects stops=9', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/flights/search').query({ ...body, stops: '9' });
    expect(res.status).toBe(400);
  });

  it('supports multi-value stops and airline filters', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/flights/search/one-way')
      .send({ ...body, stops: [0, 1], airlines: ['AA', 'DL'] });
    expect(res.status).toBe(200);
    expect(res.body.data.every((f: any) => [0, 1].includes(f.stops))).toBe(true);
  });
});

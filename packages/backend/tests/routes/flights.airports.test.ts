import express from 'express';
import request from 'supertest';
import { createFlightRoutes } from '../../src/api/routes/flights';
import type { FlightSearchService } from '../../src/services/flightSearchService';
import type { FlexibleSearchService } from '../../src/services/multi-city-search';
import { errorHandler } from '../../src/utils/errorHandler';

describe('canonical airports on the flight routes (#1048)', () => {
  const searchFlights = jest.fn();
  const searchMultiCity = jest.fn();
  const app = express()
    .use(express.json())
    .use(
      '/flights',
      createFlightRoutes(
        { searchFlights } as unknown as FlightSearchService,
        undefined,
        { searchMultiCity } as unknown as FlexibleSearchService,
      ),
    )
    .use(errorHandler);
  const query = { to: 'LHR', date: '2026-11-15', passengers: 1 };

  beforeEach(() => searchFlights.mockResolvedValue({ data: [], pagination: {} }));

  it('returns canonical records from the airport lookup', async () => {
    const res = await request(app).get('/flights/airports').query({ q: 'jfk' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({
        code: 'JFK',
        city: 'New York',
        country: 'US',
        timeZone: 'America/New_York',
      }),
    ]);
  });

  it('tolerates a repeated query parameter', async () => {
    const res = await request(app).get('/flights/airports?q=a&q=b');
    expect(res.status).toBe(200);
  });

  it('passes normalized codes to the search', async () => {
    const res = await request(app).get('/flights/search').query({ ...query, from: ' jfk ' });
    expect(res.status).toBe(200);
    expect(searchFlights).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'JFK', to: 'LHR' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it.each([
    ['ZZZ', 'Unknown airport code: ZZZ'],
    ['J1K', 'Airport code must be a three-letter IATA code'],
  ])('rejects %s before searching', async (from, message) => {
    const res = await request(app).get('/flights/search').query({ ...query, from });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(message);
    expect(searchFlights).not.toHaveBeenCalled();
  });

  it('rejects unknown airports in multi-city segments', async () => {
    const segment = { origin: 'JFK', destination: 'LHR', date: '2026-11-15', passengers: 1 };
    const res = await request(app)
      .post('/flights/multi-city')
      .send({ segments: [segment, { ...segment, origin: 'ZZZ' }], passengers: 1 });
    expect(res.status).toBe(400);
    expect(searchMultiCity).not.toHaveBeenCalled();
  });
});

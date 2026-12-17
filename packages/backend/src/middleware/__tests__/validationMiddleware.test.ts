import { z } from 'zod';
import {
  getQuerySchemaForPath,
  validateQuery,
  validateRequest,
} from '../validationMiddleware';

function makeRes() {
  const res: any = {
    locals: { requestId: 'req-test-1381' },
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('Shared API query parameter validation (#1381)', () => {
  it('validates and coerces GET query params via validateRequest', () => {
    const schema = z.object({ page: z.coerce.number().int().min(1) }).strict();
    const middleware = validateRequest('/custom/list', { querySchema: schema });
    const req: any = { method: 'GET', query: { page: '3' }, body: {} };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.query).toEqual({ page: 3 });
  });

  it('returns standardized 400 VALIDATION_ERROR for malformed or unexpected query params', () => {
    const schema = z.object({ page: z.coerce.number().int().min(1) }).strict();
    const middleware = validateQuery(schema);
    const req: any = { method: 'GET', query: { page: '0', extra: 'bad' } };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        message: 'Validation error',
        code: 'VALIDATION_ERROR',
        requestId: 'req-test-1381',
      },
    });
  });

  it('registers /api/v1/flights/search query schema', () => {
    expect(getQuerySchemaForPath('/api/v1/flights/search')).toBeDefined();
  });
});

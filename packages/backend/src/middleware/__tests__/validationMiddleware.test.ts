import { z } from 'zod';
import {
  getQuerySchemaForPath,
  getSchemaForPath,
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

  it('rejects empty account recovery bodies with field-level errors', () => {
    const schema = getSchemaForPath('/api/v1/auth/recover');
    expect(schema).toBeDefined();
    const middleware = validateRequest('/api/v1/auth/recover');
    const req: any = { method: 'POST', body: undefined };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['walletAddress'] }),
        expect.objectContaining({ path: ['recoveryCode'] }),
      ]),
    );
  });
});

describe('Traveler auth request validation', () => {
  it('normalizes a Stellar address for the challenge endpoint', () => {
    const middleware = validateRequest('/api/v1/auth/challenge');
    const req: any = {
      method: 'POST',
      body: { walletAddress: ` ${'g' + 'a'.repeat(55)} ` },
    };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body.walletAddress).toBe('G' + 'A'.repeat(55));
  });

  it('returns field-level errors for missing sign-in fields', () => {
    const middleware = validateRequest('/api/v1/auth/verify');
    const req: any = {
      method: 'POST',
      body: { walletAddress: 'G' + 'A'.repeat(55) },
    };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['signature'] }),
        expect.objectContaining({ path: ['walletType'] }),
      ]),
    );
  });

  it('rejects a missing refresh token with a field-level validation error', () => {
    const middleware = validateRequest('/api/v1/auth/refresh');
    const req: any = { method: 'POST', body: { refreshToken: '  ' } };
    const res = makeRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ['refreshToken'] })]),
    );
  });
});

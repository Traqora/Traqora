import { parseRetryAfterMs, SupplierError, toSupplierError } from '../../src/services/supplier/supplierErrors';

const http = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    code: status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
    response: { status, headers, data: { errors: [{ detail: 'internal detail' }] } },
    config: { headers: { Authorization: 'Bearer secret-token' } },
  });

describe('toSupplierError (#1043)', () => {
  it.each([
    ['429', http(429), 'SUPPLIER_RATE_LIMITED', 503, true],
    ['408', http(408), 'SUPPLIER_TIMEOUT', 504, true],
    ['504', http(504), 'SUPPLIER_TIMEOUT', 504, true],
    ['400', http(400), 'SUPPLIER_INVALID_REQUEST', 422, false],
    ['500', http(500), 'SUPPLIER_UNAVAILABLE', 503, true],
    ['503', http(503), 'SUPPLIER_UNAVAILABLE', 503, true],
    ['401 (our credentials)', http(401), 'SUPPLIER_UNAVAILABLE', 503, false],
    ['axios timeout', Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' }), 'SUPPLIER_TIMEOUT', 504, true],
    ['connection reset', Object.assign(new Error('read'), { code: 'ECONNRESET' }), 'SUPPLIER_UNAVAILABLE', 503, true],
    ['unknown error', new TypeError('x is undefined'), 'SUPPLIER_UNAVAILABLE', 503, false],
    ['non-error value', undefined, 'SUPPLIER_UNAVAILABLE', 503, false],
  ])('maps %s', (_name, input, code, statusCode, retryable) => {
    expect(toSupplierError(input, 'search')).toMatchObject({ code, statusCode, retryable });
  });

  it('never carries the raw supplier error', () => {
    const error = toSupplierError(http(500), 'search');
    expect(JSON.stringify({ ...error, message: error.message })).not.toMatch(/secret-token|internal detail/);
  });

  it('returns an existing SupplierError unchanged', () => {
    const error = new SupplierError('SUPPLIER_TIMEOUT');
    expect(toSupplierError(error)).toBe(error);
  });

  it('carries Retry-After from a 429', () => {
    expect(toSupplierError(http(429, { 'retry-after': '7' })).retryAfterMs).toBe(7000);
  });
});

describe('parseRetryAfterMs', () => {
  it('accepts seconds and HTTP dates and rejects anything else', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(parseRetryAfterMs('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfterMs('Wed, 31 Dec 2025 00:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfterMs('soon')).toBeUndefined();
    expect(parseRetryAfterMs('-1')).toBeUndefined();
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
  });
});

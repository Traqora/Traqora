/**
 * Stable, client-safe errors for flight supplier failures (#1043).
 *
 * Everything a supplier (or the network in front of it) can throw is reduced to
 * one of the codes below. Messages are fixed strings: raw supplier responses,
 * URLs, credentials and hostnames never reach the client. Diagnostic detail
 * (operation, upstream status, attempt count) travels in `context`, which the
 * HTTP error handler does not serialise.
 *
 * The codes and statuses are a public contract, documented in
 * docs/api/SUPPLIER_ERRORS.md.
 */

import { AppError, isTransientError } from '../ErrorHandlingService';

export type SupplierErrorCode =
  | 'SUPPLIER_TIMEOUT'
  | 'SUPPLIER_RATE_LIMITED'
  | 'SUPPLIER_INVALID_REQUEST'
  | 'SUPPLIER_UNAVAILABLE'
  | 'SUPPLIER_REQUEST_CANCELLED';

const DEFINITIONS: Record<
  SupplierErrorCode,
  { statusCode: number; retryable: boolean; message: string }
> = {
  SUPPLIER_TIMEOUT: {
    statusCode: 504,
    retryable: true,
    message: 'The flight supplier took too long to respond. Please try again.',
  },
  // 503 rather than 429: the caller has not exceeded a limit, our supplier account has.
  SUPPLIER_RATE_LIMITED: {
    statusCode: 503,
    retryable: true,
    message: 'Flight search is busy right now. Please try again shortly.',
  },
  SUPPLIER_INVALID_REQUEST: {
    statusCode: 422,
    retryable: false,
    message:
      'The flight supplier could not process this request. Check the route, date and passengers.',
  },
  SUPPLIER_UNAVAILABLE: {
    statusCode: 503,
    retryable: true,
    message: 'The flight supplier is currently unavailable. Please try again later.',
  },
  // Only seen in logs: the client that would have received it has disconnected.
  SUPPLIER_REQUEST_CANCELLED: {
    statusCode: 499,
    retryable: false,
    message: 'The request was cancelled.',
  },
};

export type SupplierErrorContext = {
  operation?: string;
  /** HTTP status returned by the supplier, when there was one. */
  supplierStatus?: number;
  /** Transport error code, e.g. ECONNRESET. */
  transportCode?: string;
  /** Supplier calls made before giving up. */
  attempts?: number;
};

export class SupplierError extends AppError {
  declare readonly code: SupplierErrorCode;
  declare readonly context: SupplierErrorContext;

  constructor(
    code: SupplierErrorCode,
    options: {
      /** Overrides the default, e.g. rejected credentials are an outage that a retry cannot fix. */
      retryable?: boolean;
      retryAfterMs?: number;
      context?: SupplierErrorContext;
    } = {},
  ) {
    const definition = DEFINITIONS[code];
    super(definition.message, {
      code,
      statusCode: definition.statusCode,
      retryable: options.retryable ?? definition.retryable,
      retryAfterMs: options.retryAfterMs,
      context: { ...options.context },
    });
    this.name = 'SupplierError';
  }
}

const TIMEOUT_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ESOCKETTIMEDOUT']);
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ERR_NETWORK',
]);

/** `Retry-After` as milliseconds; accepts delta-seconds and HTTP dates. */
export function parseRetryAfterMs(value: unknown, now = Date.now()): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const raw = String(value).trim();
  if (raw === '') return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds)) {
    return seconds >= 0 ? Math.ceil(seconds * 1000) : undefined;
  }

  const date = Date.parse(raw);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Classifies anything thrown by a supplier call. Idempotent for SupplierError. */
export function toSupplierError(error: unknown, operation?: string): SupplierError {
  if (error instanceof SupplierError) return error;

  const source = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
    response?: { status?: unknown; headers?: Record<string, unknown> };
  };
  const rawStatus = source.response?.status ?? source.status;
  const supplierStatus = typeof rawStatus === 'number' ? rawStatus : undefined;
  const transportCode = typeof source.code === 'string' ? source.code : undefined;
  const context: SupplierErrorContext = { operation, supplierStatus, transportCode };

  if (supplierStatus !== undefined) {
    if (supplierStatus === 429) {
      return new SupplierError('SUPPLIER_RATE_LIMITED', {
        retryAfterMs: parseRetryAfterMs(source.response?.headers?.['retry-after']),
        context,
      });
    }
    if (supplierStatus === 408 || supplierStatus === 504) {
      return new SupplierError('SUPPLIER_TIMEOUT', { context });
    }
    if (supplierStatus === 401 || supplierStatus === 403) {
      // Our credentials were rejected: nothing the client sent is wrong.
      return new SupplierError('SUPPLIER_UNAVAILABLE', { retryable: false, context });
    }
    if (supplierStatus >= 400 && supplierStatus < 500) {
      return new SupplierError('SUPPLIER_INVALID_REQUEST', { context });
    }
    return new SupplierError('SUPPLIER_UNAVAILABLE', { context });
  }

  const message = typeof source.message === 'string' ? source.message : '';
  if ((transportCode && TIMEOUT_CODES.has(transportCode)) || /time(d\s)?out/i.test(message)) {
    return new SupplierError('SUPPLIER_TIMEOUT', { context });
  }

  return new SupplierError('SUPPLIER_UNAVAILABLE', {
    retryable: (transportCode !== undefined && NETWORK_CODES.has(transportCode)) || isTransientError(error),
    context,
  });
}

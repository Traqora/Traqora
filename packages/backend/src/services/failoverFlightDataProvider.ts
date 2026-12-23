/**
 * Flight provider failover (#779).
 *
 * Problem
 * -------
 * Flight search had exactly one data provider (the offchain repository). If it
 * threw — transient DB error, pool exhaustion — the whole search failed with a
 * 500 and there was no seam to fall back to another source.
 *
 * Contract
 * --------
 * FailoverFlightDataProvider implements the existing OffchainFlightDataProvider
 * seam (same inputs: FlightSearchCriteria + FlightPagination), so it drops into
 * FlightSearchService's optional `provider` argument unchanged.
 *
 *   Inputs : an ordered list of { name, provider } entries. Order is the
 *            failover priority — first entry is tried first.
 *   Outputs: the first provider's successful Flight[] result.
 *   Error cases:
 *     - every provider fails → FlightProviderUnavailableError carrying the
 *       per-attempt record (provider name, latency, error). The message names
 *       every provider tried and is for logs; the HTTP layer responds with
 *       `supplierError`, which is client-safe (#1043).
 *     - the caller aborted → SupplierError(SUPPLIER_REQUEST_CANCELLED) and no
 *       further provider is tried (#1045)
 *     - an empty provider list → constructed as invalid and throws
 *       FlightProviderUnavailableError immediately on use (defensive; the
 *       default factory never produces one).
 *
 * Behaviour:
 *   - providers are tried strictly in order; the first success wins and later
 *     providers are never invoked for that call
 *   - each attempt is timed and logged (provider, durationMs, error) so
 *     operators can see failover frequency in the logs
 *   - no retries *within* a provider — retry/policy concerns stay with each
 *     provider; this layer only switches sources
 */

import { logger } from '../utils/logger';
import {
  Flight,
  FlightPagination,
  FlightSearchCriteria,
} from '../types/flight';
import { FlightSearchOptions, OffchainFlightDataProvider } from './offchainFlightDataProvider';
import { SupplierError } from './supplier/supplierErrors';

export interface NamedFlightDataProvider {
  /** Stable identifier used in logs and error messages (e.g. "repository"). */
  name: string;
  provider: OffchainFlightDataProvider;
}

export interface FailoverAttempt {
  provider: string;
  succeeded: boolean;
  latencyMs: number;
  error?: string;
}

export class FlightProviderUnavailableError extends Error {
  readonly attempts: FailoverAttempt[];
  /** What to tell the client: the last supplier failure, or a generic outage. */
  readonly supplierError: SupplierError;

  constructor(attempts: FailoverAttempt[], supplierError?: SupplierError) {
    const tried = attempts.map((a) => a.provider).join(', ');
    const lastError = attempts[attempts.length - 1]?.error;
    super(
      `All flight providers failed (${tried})` +
        (lastError ? `: ${lastError}` : ''),
    );
    this.name = 'FlightProviderUnavailableError';
    this.attempts = attempts;
    this.supplierError = supplierError ?? new SupplierError('SUPPLIER_UNAVAILABLE');
  }
}

export class FailoverFlightDataProvider implements OffchainFlightDataProvider {
  private readonly providers: NamedFlightDataProvider[];

  constructor(providers: NamedFlightDataProvider[]) {
    this.providers = providers;
  }

  async search(
    criteria: FlightSearchCriteria,
    pagination: FlightPagination,
    options: FlightSearchOptions = {},
  ): Promise<Flight[]> {
    if (this.providers.length === 0) {
      throw new FlightProviderUnavailableError([]);
    }

    const attempts: FailoverAttempt[] = [];
    let supplierError: SupplierError | undefined;

    for (const { name, provider } of this.providers) {
      if (options.signal?.aborted) {
        throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');
      }

      const startedAt = Date.now();
      try {
        const flights = await provider.search(criteria, pagination, options);
        const latencyMs = Date.now() - startedAt;
        attempts.push({ provider: name, succeeded: true, latencyMs });
        options.onProviderResults?.({
          complete: attempts.length === 1,
          succeeded: 1,
          failed: attempts.length - 1,
        });
        if (attempts.length > 1) {
          logger.warn('Flight provider failover succeeded (#779)', {
            providerUsed: name,
            failedOverFrom: attempts.slice(0, -1).map((a) => a.provider),
            latencyMs,
          });
        } else {
          logger.debug('Flight provider succeeded', { provider: name, latencyMs });
        }
        return flights;
      } catch (error) {
        if (options.signal?.aborted) {
          throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');
        }
        if (error instanceof SupplierError) {
          supplierError = error;
        }
        const latencyMs = Date.now() - startedAt;
        const message = error instanceof Error ? error.message : String(error);
        attempts.push({
          provider: name,
          succeeded: false,
          latencyMs,
          error: message,
        });
        logger.warn('Flight provider failed, trying next (#779)', {
          provider: name,
          latencyMs,
          error: message,
        });
      }
    }

    throw new FlightProviderUnavailableError(attempts, supplierError);
  }
}

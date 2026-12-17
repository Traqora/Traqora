/**
 * Amadeus API Client
 * Handles authentication and API calls to Amadeus flight data endpoints
 */

import axios, { AxiosInstance } from 'axios';
import { logger } from '../../utils/logger';
import { RetryOptions } from '../../services/ErrorHandlingService';
import { CircuitBreaker } from './flightSyncService';
import { SupplierError, toSupplierError } from '../supplier/supplierErrors';
import { SupplierRateLimiter } from '../supplier/supplierRateLimiter';
import { abortable, runSupplierRequest, SupplierRetryPolicy } from '../supplier/supplierRequest';
import {
  AmadeusFlightData,
  AmadeusFlightStatus,
  AirlineFlightData,
  FlightStatus,
} from '../../types/flightSync';

interface AmadeusConfig {
  clientId: string;
  clientSecret: string;
  baseUrl?: string;
  /** Timeout of a single HTTP attempt in milliseconds */
  timeout?: number;
  /** Budget for a whole operation (token, queueing, attempts, backoff) in milliseconds */
  deadlineMs?: number;
  /** Circuit breaker threshold (number of failures before opening) */
  circuitBreakerThreshold?: number;
  /** Circuit breaker reset timeout in milliseconds */
  circuitBreakerResetTimeout?: number;
  /** Retry options for API calls */
  retryOptions?: Pick<RetryOptions, 'retries' | 'baseDelayMs' | 'maxDelayMs' | 'jitter'>;
  /** Outbound throttle; pass a shared one when several clients use the same account */
  rateLimiter?: SupplierRateLimiter;
}

export type AmadeusTravelClass = 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS' | 'FIRST';
export interface SupplierCallOptions {
  /** Abort to stop the call, e.g. when the HTTP client disconnects */
  signal?: AbortSignal;
}

const SUPPLIER = 'amadeus';
const AUTH_TIMEOUT_MS = 10000;

interface AmadeusTokenResponse {
  type: string;
  username: string;
  application_name: string;
  client_id: string;
  token_type: string;
  access_token: string;
  expires_in: number;
  scope: string;
  state: string;
}

export class AmadeusAnalyticsClient {
  private axiosInstance: AxiosInstance;
  private clientId: string;
  private clientSecret: string;
  private accessToken: string | null = null;
  private tokenExpiresAt: number = 0;
  private baseUrl: string;
  private requestCount: number = 0;
  private rateLimitRemaining: number = -1;
  private circuitBreaker: CircuitBreaker;
  private circuitResetTimeoutMs: number;
  private retryPolicy: SupplierRetryPolicy;
  private rateLimiter: SupplierRateLimiter;
  private deadlineMs: number;
  private pendingToken: Promise<string> | null = null;

  constructor(config: AmadeusConfig) {
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.baseUrl = config.baseUrl || 'https://test.api.amadeus.com';

    this.axiosInstance = axios.create({
      baseURL: this.baseUrl,
      timeout: config.timeout || 30000,
    });

    this.circuitResetTimeoutMs = config.circuitBreakerResetTimeout || 60000;
    this.circuitBreaker = new CircuitBreaker(
      config.circuitBreakerThreshold || 5,
      this.circuitResetTimeoutMs,
    );

    this.deadlineMs = config.deadlineMs ?? 30000;
    this.rateLimiter = config.rateLimiter ?? new SupplierRateLimiter();
    this.retryPolicy = {
      maxRetries: config.retryOptions?.retries ?? 2,
      baseDelayMs: config.retryOptions?.baseDelayMs ?? 250,
      maxDelayMs: config.retryOptions?.maxDelayMs ?? 10000,
      jitter: config.retryOptions?.jitter ?? true,
    };

    // Add response interceptor to track rate limiting
    this.axiosInstance.interceptors.response.use(
      (response) => {
        this.rateLimitRemaining = parseInt(
          response.headers['x-ratelimit-remaining'] || '-1',
          10
        );
        return response;
      },
      (error) => Promise.reject(error)
    );
  }

  /**
   * Runs a read through the circuit breaker, throttle, deadline and retry policy.
   *
   * Only supplier outages and timeouts count towards the breaker: a rejected
   * request, a throttled one or a client that hung up says nothing about the
   * supplier's health.
   */
  private async executeRead<T>(
    operation: string,
    fn: (signal: AbortSignal) => Promise<T>,
    options: SupplierCallOptions & { deadlineMs: number },
  ): Promise<T> {
    const breaker = this.circuitBreaker.getStatus();
    if (breaker.state === 'OPEN') {
      const reopensAt = (breaker.lastFailureTime?.getTime() ?? Date.now()) + this.circuitResetTimeoutMs;
      throw new SupplierError('SUPPLIER_UNAVAILABLE', {
        retryAfterMs: Math.max(0, reopensAt - Date.now()),
        context: { operation, attempts: 0 },
      });
    }

    try {
      const result = await runSupplierRequest(fn, {
        supplier: SUPPLIER,
        operation,
        idempotent: true,
        deadlineMs: options.deadlineMs,
        retry: this.retryPolicy,
        limiter: this.rateLimiter,
        signal: options.signal,
      });
      this.circuitBreaker.recordSuccess();
      return result;
    } catch (cause) {
      const error = toSupplierError(cause, operation);
      if (error.code === 'SUPPLIER_UNAVAILABLE' || error.code === 'SUPPLIER_TIMEOUT') {
        this.circuitBreaker.recordFailure();
      }
      throw error;
    }
  }

  /**
   * Fetches a resource with a valid token. The deadline covers obtaining the
   * token as well as the read itself.
   */
  private async authorizedGet<T>(
    operation: string,
    path: string,
    params: Record<string, unknown>,
    { signal }: SupplierCallOptions,
  ) {
    const deadlineAt = Date.now() + this.deadlineMs;
    const token = await this.authenticate({ signal });

    const response = await this.executeRead(
      operation,
      (attemptSignal) =>
        this.axiosInstance.get<T>(path, {
          params,
          headers: { Authorization: `Bearer ${token}` },
          signal: attemptSignal,
        }),
      { signal, deadlineMs: Math.max(0, deadlineAt - Date.now()) },
    );
    this.requestCount++;
    return response;
  }

  /** Log fields for a failed call. Never includes the raw error: it carries credentials. */
  private describeFailure(error: SupplierError) {
    return { error: error.message, code: error.code, ...error.context };
  }

  /**
   * Authenticate and get access token.
   *
   * Concurrent callers share one token request, so a cold start costs a single
   * call. A caller that aborts stops waiting without failing the others.
   */
  async authenticate({ signal }: SupplierCallOptions = {}): Promise<string> {
    if (signal?.aborted) throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');

    // Return existing token if still valid
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    if (!this.pendingToken) {
      this.pendingToken = this.requestToken().finally(() => {
        this.pendingToken = null;
      });
    }

    try {
      return await abortable(this.pendingToken, signal);
    } catch (error) {
      if (signal?.aborted) throw new SupplierError('SUPPLIER_REQUEST_CANCELLED');
      throw error;
    }
  }

  private async requestToken(): Promise<string> {
    try {
      const response = await this.executeRead(
        'authenticate',
        (attemptSignal) =>
          axios.post<AmadeusTokenResponse>(
            `${this.baseUrl}/v1/security/oauth2/token`,
            new URLSearchParams({
              grant_type: 'client_credentials',
              client_id: this.clientId,
              client_secret: this.clientSecret,
            }).toString(),
            {
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              timeout: AUTH_TIMEOUT_MS,
              signal: attemptSignal,
            }
          ),
        { deadlineMs: Math.min(AUTH_TIMEOUT_MS, this.deadlineMs) },
      );

      this.accessToken = response.data.access_token;
      // Set expiry 5 minutes before actual expiry
      this.tokenExpiresAt = Date.now() + (response.data.expires_in - 300) * 1000;

      logger.info('Amadeus authentication successful', {
        expiresIn: response.data.expires_in,
      });

      return this.accessToken;
    } catch (cause) {
      const error = toSupplierError(cause, 'authenticate');
      logger.error('Amadeus authentication failed', this.describeFailure(error));
      // A rejected token request is our misconfiguration, not a bad client request.
      throw error.code === 'SUPPLIER_INVALID_REQUEST'
        ? new SupplierError('SUPPLIER_UNAVAILABLE', { retryable: false, context: error.context })
        : error;
    }
  }

  /**
   * Search for flights.
   *
   * Failures are logged and reported as an empty list unless `throwOnError` is
   * set, which callers need when "no offers" and "supplier down" must differ.
   */
  async searchFlights(params: {
    originLocationCode: string;
    destinationLocationCode: string;
    departureDate: string;
    adults: number;
    max?: number;
    travelClass?: AmadeusTravelClass;
    nonStop?: boolean;
    /** Whole units of `currencyCode`, per traveler. */
    maxPrice?: number;
    /** Comma-separated IATA airline codes. */
    includedAirlineCodes?: string;
    currencyCode?: string;
    throwOnError?: boolean;
  }): Promise<AmadeusFlightData[]> {
    try {
      const token = await this.authenticate();

      const response = await this.executeWithResilience('searchFlights', async () => {
        return this.axiosInstance.get<{
          data: AmadeusFlightData[];
          dictionaries?: Record<string, any>;
        }>('/v2/shopping/flight-offers', {
          params: {
            originLocationCode: params.originLocationCode,
            destinationLocationCode: params.destinationLocationCode,
            departureDate: params.departureDate,
            adults: params.adults,
            max: params.max || 50,
            // axios drops undefined params, so unset filters are not sent.
            travelClass: params.travelClass,
            nonStop: params.nonStop,
            maxPrice: params.maxPrice,
            includedAirlineCodes: params.includedAirlineCodes,
            currencyCode: params.currencyCode,
          },
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
      });
   * Rejects with a SupplierError when the supplier cannot answer, so an outage is
   * never mistaken for "no flights".
   */
  async searchFlights(
    params: {
      originLocationCode: string;
      destinationLocationCode: string;
      departureDate: string;
      adults: number;
      max?: number;
    },
    options: SupplierCallOptions = {},
  ): Promise<AmadeusFlightData[]> {
    try {
      const response = await this.authorizedGet<{
        data: AmadeusFlightData[];
        dictionaries?: Record<string, any>;
      }>(
        'searchFlights',
        '/v2/shopping/flight-offers',
        {
          originLocationCode: params.originLocationCode,
          destinationLocationCode: params.destinationLocationCode,
          departureDate: params.departureDate,
          adults: params.adults,
          max: params.max || 50,
        },
        options,
      );

      logger.debug('Amadeus flight search successful', {
        origin: params.originLocationCode,
        destination: params.destinationLocationCode,
        resultCount: response.data.data?.length || 0,
      });

      return response.data.data || [];
    } catch (cause) {
      const error = toSupplierError(cause, 'searchFlights');
      if (error.code === 'SUPPLIER_REQUEST_CANCELLED') {
        logger.info('Amadeus flight search cancelled', this.describeFailure(error));
      } else {
        logger.error('Amadeus flight search failed', { ...this.describeFailure(error), params });
      }
      throw error;
    }
  }

  /**
   * Get flight status
   */
  async getFlightStatus(
    params: {
      carrierCode: string;
      flightNumber: string;
      scheduledDepartureDate: string;
    },
    options: SupplierCallOptions = {},
  ): Promise<AmadeusFlightStatus | null> {
    try {
      const response = await this.authorizedGet<{ data: AmadeusFlightStatus[] }>(
        'getFlightStatus',
        '/v2/schedule/flights',
        {
          carrierCode: params.carrierCode,
          flightNumber: params.flightNumber,
          scheduledDepartureDate: params.scheduledDepartureDate,
        },
        options,
      );

      if (response.data.data && response.data.data.length > 0) {
        logger.debug('Amadeus flight status retrieved', {
          flightNumber: params.flightNumber,
          status: response.data.data[0].operationalStatus,
        });
        return response.data.data[0];
      }

      return null;
    } catch (cause) {
      logger.error('Amadeus flight status request failed', {
        ...this.describeFailure(toSupplierError(cause, 'getFlightStatus')),
        params,
      });
      return null;
    }
  }

  /**
   * Get airport details (for terminal, gate information)
   */
  async getAirportDetails(
    airportCode: string,
    options: SupplierCallOptions = {},
  ): Promise<Record<string, any> | null> {
    try {
      const response = await this.authorizedGet<{ data?: Record<string, any>[] }>(
        'getAirportDetails',
        '/v1/reference-data/locations',
        { subType: 'AIRPORT', keyword: airportCode },
        options,
      );

      return response.data.data?.[0] || null;
    } catch (cause) {
      logger.error('Amadeus airport details request failed', {
        ...this.describeFailure(toSupplierError(cause, 'getAirportDetails')),
        airportCode,
      });
      return null;
    }
  }

  /**
   * Batch process flight offers to normalized format
   */
  normalizeFlightData(amadeusData: AmadeusFlightData): AirlineFlightData | null {
    try {
      if (!amadeusData.itineraries || amadeusData.itineraries.length === 0) {
        return null;
      }

      const outboundItinerary = amadeusData.itineraries[0];
      const firstSegment = outboundItinerary.segments[0];

      if (!firstSegment) return null;

      const departureTime = new Date(firstSegment.departure.at);
      const arrivalTime = new Date(firstSegment.arrival.at);
      const priceInCents = Math.round(
        parseFloat(amadeusData.price.grandTotal) * 100
      );

      return {
        flightNumber: firstSegment.number,
        airlineCode: firstSegment.operatingAirline.carrierCode,
        departureAirport: firstSegment.departure.iataCode,
        arrivalAirport: firstSegment.arrival.iataCode,
        scheduledDeparture: departureTime,
        scheduledArrival: arrivalTime,
        status: 'SCHEDULED' as FlightStatus,
        gate: firstSegment.departure.terminal || undefined,
        terminal: firstSegment.departure.terminal || undefined,
        aircraft: firstSegment.aircraft.code,
        capacity: amadeusData.numberOfBookableSeats * 2, // Estimate
        seatsAvailable: amadeusData.numberOfBookableSeats,
        price: priceInCents,
        priceCurrency: amadeusData.price.currency,
      };
    } catch (error) {
      logger.error('Failed to normalize Amadeus flight data', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * Health check
   */
  async healthCheck(): Promise<boolean> {
    try {
      const token = await this.authenticate();
      return !!token;
    } catch {
      return false;
    }
  }

  /**
   * Get analytics
   */
  getAnalytics() {
    return {
      requestCount: this.requestCount,
      rateLimitRemaining: this.rateLimitRemaining,
      hasValidToken: this.accessToken !== null && Date.now() < this.tokenExpiresAt,
    };
  }

  /**
   * Get circuit breaker status
   */
  getCircuitBreakerStatus() {
    return this.circuitBreaker.getStatus();
  }
}

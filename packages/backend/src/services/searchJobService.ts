import { randomUUID } from 'crypto';
import { logger } from '../utils/logger';
import { FlightSearchCriteria, FlightSearchResponse } from '../types/flight';
import { FlightSearchService } from './flightSearchService';
import { FlightSearchProgress } from './offchainFlightDataProvider';
import { convertFlightSearchResultCurrency } from './flightSearchCurrency';
import { SupplierError } from './supplier/supplierErrors';

/**
 * Async flight-search jobs with progress reporting and cancellation.
 *
 * POST /search/jobs returns a job id immediately; the search runs in the
 * background and reports stage progress that clients consume over SSE
 * (GET /search/jobs/:id/events) or poll (GET /search/jobs/:id). Cancellation
 * aborts the underlying provider call through the same AbortSignal the
 * synchronous search already honours.
 *
 * Jobs are held in memory: they are short-lived (results are also cached by
 * FlightSearchService), expire after `ttlMs`, and are capped per owner and
 * globally so a client cannot fan out unlimited provider calls.
 */

export type SearchJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SearchJobEvent {
  seq: number;
  type: 'status' | 'progress' | 'result' | 'error';
  status?: SearchJobStatus;
  stage?: string;
  progress?: number;
  message?: string;
  at: string;
}

export interface SearchJobError {
  code: string;
  message: string;
}

export interface SearchJob {
  id: string;
  status: SearchJobStatus;
  /** Sanitised copy of the request — never contains credentials. */
  request: SearchJobRequest;
  ownerKey: string;
  createdAt: string;
  updatedAt: string;
  events: SearchJobEvent[];
  result?: FlightSearchResponse;
  error?: SearchJobError;
}

export interface SearchJobRequest extends FlightSearchCriteria {
  /** Target currency for converted pricing; defaults to USD. */
  currency?: string;
}

export class SearchJobLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchJobLimitError';
  }
}

export interface SearchJobServiceOptions {
  /** Active jobs allowed per owner key (user id or IP). Default 3. */
  maxActivePerOwner?: number;
  /** Active jobs allowed across all owners. Default 100. */
  maxActiveGlobal?: number;
  /** Job retention after completion/failure. Default 15 minutes. */
  ttlMs?: number;
  /** Cap on buffered progress events per job. Default 200. */
  maxEvents?: number;
}

interface JobRecord extends SearchJob {
  controller: AbortController;
}

const TERMINAL_STATUSES: ReadonlySet<SearchJobStatus> = new Set([
  'completed',
  'failed',
  'cancelled',
]);

export class SearchJobService {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly maxActivePerOwner: number;
  private readonly maxActiveGlobal: number;
  private readonly ttlMs: number;
  private readonly maxEvents: number;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly searchService: FlightSearchService,
    options: SearchJobServiceOptions = {},
  ) {
    this.maxActivePerOwner = options.maxActivePerOwner ?? 3;
    this.maxActiveGlobal = options.maxActiveGlobal ?? 100;
    this.ttlMs = options.ttlMs ?? 15 * 60 * 1000;
    this.maxEvents = options.maxEvents ?? 200;

    this.sweepTimer = setInterval(() => this.sweep(), 60_000);
    // Don't keep the process alive just for the sweeper.
    this.sweepTimer.unref?.();
  }

  /** Stop the retention sweeper (used by tests and shutdown). */
  dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  /** Number of jobs still holding a provider call. */
  get activeCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (!TERMINAL_STATUSES.has(job.status)) count += 1;
    }
    return count;
  }

  startJob(request: SearchJobRequest, ownerKey: string): SearchJob {
    const activeForOwner = [...this.jobs.values()].filter(
      (job) => job.ownerKey === ownerKey && !TERMINAL_STATUSES.has(job.status),
    ).length;
    if (activeForOwner >= this.maxActivePerOwner) {
      throw new SearchJobLimitError(
        `Too many concurrent searches (max ${this.maxActivePerOwner} per client)`,
      );
    }
    if (this.activeCount >= this.maxActiveGlobal) {
      throw new SearchJobLimitError('Search is busy right now. Please try again shortly.');
    }

    const now = new Date().toISOString();
    const record: JobRecord = {
      id: randomUUID(),
      status: 'queued',
      request: { ...request },
      ownerKey,
      createdAt: now,
      updatedAt: now,
      events: [],
      controller: new AbortController(),
    };
    this.jobs.set(record.id, record);
    this.emit(record, 'status', { status: 'queued', message: 'Search queued' });

    // Fire and forget: the job owns its own error handling.
    void this.run(record).catch((error) => {
      logger.error('search job runner crashed', {
        jobId: record.id,
        error: error instanceof Error ? error.message : String(error),
      });
      this.fail(record, {
        code: 'SEARCH_JOB_FAILED',
        message: 'The search could not be completed. Please try again.',
      });
    });

    return this.snapshot(record);
  }

  /** Returns the job only when `ownerKey` owns it; undefined otherwise (404). */
  getJob(id: string, ownerKey: string): SearchJob | undefined {
    const record = this.jobs.get(id);
    if (!record || record.ownerKey !== ownerKey) return undefined;
    return this.snapshot(record);
  }

  /**
   * Requests cancellation. Returns the updated job, or undefined when the id
   * is unknown or owned by someone else.
   */
  cancelJob(id: string, ownerKey: string): SearchJob | undefined {
    const record = this.jobs.get(id);
    if (!record || record.ownerKey !== ownerKey) return undefined;

    if (!TERMINAL_STATUSES.has(record.status)) {
      record.controller.abort();
      // If the runner hasn't observed the signal yet, mark it now; the runner
      // will still emit the terminal 'cancelled' status when it unwinds.
      this.setStatus(record, 'cancelled');
      this.emit(record, 'status', { status: 'cancelled', message: 'Search cancelled' });
    }
    return this.snapshot(record);
  }

  private async run(record: JobRecord): Promise<void> {
    this.setStatus(record, 'running');
    this.emit(record, 'status', { status: 'running', message: 'Searching flights' });

    try {
      const { currency, ...criteria } = record.request;
      const result = await this.searchService.searchFlights(criteria, {
        signal: record.controller.signal,
        onProgress: (update: FlightSearchProgress) => {
          this.emit(record, 'progress', {
            stage: update.stage,
            progress: update.progress,
            message: update.message,
          });
        },
      });

      // A cancel that landed while the provider call was in flight wins over
      // a late success.
      if (record.controller.signal.aborted || TERMINAL_STATUSES.has(record.status)) {
        return;
      }

      const converted = await convertFlightSearchResultCurrency(
        result,
        currency ?? 'USD',
      );

      record.result = converted;
      this.setStatus(record, 'completed');
      this.emit(record, 'result', { status: 'completed', message: 'Search completed' });
    } catch (error) {
      if (
        record.controller.signal.aborted ||
        TERMINAL_STATUSES.has(record.status) ||
        (error instanceof SupplierError && error.code === 'SUPPLIER_REQUEST_CANCELLED')
      ) {
        if (record.status !== 'cancelled') {
          this.setStatus(record, 'cancelled');
          this.emit(record, 'status', { status: 'cancelled', message: 'Search cancelled' });
        }
        return;
      }

      const jobError: SearchJobError =
        error instanceof SupplierError
          ? { code: error.code, message: error.message }
          : {
              code: 'SEARCH_FAILED',
              message: 'The search could not be completed. Please try again.',
            };
      this.fail(record, jobError);
    }
  }

  private fail(record: JobRecord, error: SearchJobError): void {
    record.error = error;
    this.setStatus(record, 'failed');
    this.emit(record, 'error', { status: 'failed', message: error.message });
  }

  private setStatus(record: JobRecord, status: SearchJobStatus): void {
    record.status = status;
    record.updatedAt = new Date().toISOString();
  }

  private emit(
    record: JobRecord,
    type: SearchJobEvent['type'],
    fields: Partial<SearchJobEvent> = {},
  ): void {
    if (record.events.length >= this.maxEvents) return;
    record.events.push({
      seq: record.events.length + 1,
      type,
      at: new Date().toISOString(),
      ...fields,
    });
    record.updatedAt = new Date().toISOString();
  }

  /** Public snapshot without the AbortController. */
  private snapshot(record: JobRecord): SearchJob {
    const { controller: _controller, ...job } = record;
    return { ...job, events: [...job.events] };
  }

  private sweep(): void {
    const cutoff = Date.now() - this.ttlMs;
    for (const [id, record] of this.jobs) {
      if (TERMINAL_STATUSES.has(record.status) && Date.parse(record.updatedAt) < cutoff) {
        this.jobs.delete(id);
      }
    }
  }
}

export const createSearchJobService = (
  searchService: FlightSearchService,
  options?: SearchJobServiceOptions,
): SearchJobService => new SearchJobService(searchService, options);

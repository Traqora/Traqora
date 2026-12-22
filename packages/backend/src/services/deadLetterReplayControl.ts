export type OperatorRole = 'ops_admin' | 'sre_operator' | 'viewer' | 'user';

export interface ReplayOperator {
  id: string;
  role: OperatorRole;
}

export interface DeadLetterJob {
  id: string;
  jobType: string;
  payload: Record<string, unknown>;
  error: string;
  failedAt: string;
  eligibleForReplay: boolean;
  status: 'failed' | 'replayed';
  replayCount: number;
}

export interface ReplayAuditEntry {
  replayId: string;
  jobId: string;
  idempotencyKey: string;
  operatorId: string;
  operatorRole: OperatorRole;
  outcome: 'succeeded' | 'failed';
  error?: string;
  replayedAt: string;
}

export interface ReplayJobResult {
  entry: ReplayAuditEntry;
  deduplicated: boolean;
}

const AUTHORIZED_ROLES = new Set<OperatorRole>(['ops_admin', 'sre_operator']);

export class DeadLetterReplayController {
  private readonly jobs = new Map<string, DeadLetterJob>();
  private readonly history: ReplayAuditEntry[] = [];
  private readonly idempotencyIndex = new Map<string, ReplayAuditEntry>();
  private replaySeq = 0;

  enqueueFailedJob(
    job: Omit<DeadLetterJob, 'status' | 'replayCount'>,
  ): DeadLetterJob {
    const stored: DeadLetterJob = {
      ...job,
      status: 'failed',
      replayCount: 0,
    };
    this.jobs.set(job.id, stored);
    return { ...stored };
  }

  inspectJobs(
    operator: ReplayOperator,
    filter?: { status?: 'failed' | 'replayed'; eligibleOnly?: boolean },
  ): DeadLetterJob[] {
    this.assertAuthorized(operator);
    return [...this.jobs.values()]
      .filter((job) => {
        if (filter?.status && job.status !== filter.status) return false;
        if (filter?.eligibleOnly && !job.eligibleForReplay) return false;
        return true;
      })
      .map((job) => ({ ...job }));
  }

  getReplayHistory(operator: ReplayOperator, jobId?: string): ReplayAuditEntry[] {
    this.assertAuthorized(operator);
    return this.history
      .filter((entry) => (!jobId ? true : entry.jobId === jobId))
      .map((entry) => ({ ...entry }));
  }

  async replayJob(
    operator: ReplayOperator,
    jobId: string,
    idempotencyKey: string,
    executor: (job: DeadLetterJob) => Promise<void> | void,
  ): Promise<ReplayJobResult> {
    this.assertAuthorized(operator);

    if (!idempotencyKey || !idempotencyKey.trim()) {
      throw new Error('idempotencyKey is required for dead-letter replay');
    }

    const dedupeKey = `${jobId}:${idempotencyKey}`;
    const existing = this.idempotencyIndex.get(dedupeKey);
    if (existing) {
      return { entry: { ...existing }, deduplicated: true };
    }

    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Dead-letter job not found: ${jobId}`);
    }
    if (!job.eligibleForReplay) {
      throw new Error(`Dead-letter job "${jobId}" is not eligible for replay`);
    }
    if (job.status === 'replayed') {
      throw new Error(`Dead-letter job "${jobId}" has already been replayed`);
    }

    this.replaySeq += 1;
    const replayId = `rpl_${String(this.replaySeq).padStart(6, '0')}`;
    const replayedAt = new Date().toISOString();

    try {
      await executor({ ...job });
      job.status = 'replayed';
      job.replayCount += 1;

      const entry: ReplayAuditEntry = {
        replayId,
        jobId,
        idempotencyKey,
        operatorId: operator.id,
        operatorRole: operator.role,
        outcome: 'succeeded',
        replayedAt,
      };
      this.history.push(entry);
      this.idempotencyIndex.set(dedupeKey, entry);
      return { entry: { ...entry }, deduplicated: false };
    } catch (err) {
      job.replayCount += 1;
      const entry: ReplayAuditEntry = {
        replayId,
        jobId,
        idempotencyKey,
        operatorId: operator.id,
        operatorRole: operator.role,
        outcome: 'failed',
        error: err instanceof Error ? err.message : String(err),
        replayedAt,
      };
      this.history.push(entry);
      this.idempotencyIndex.set(dedupeKey, entry);
      return { entry: { ...entry }, deduplicated: false };
    }
  }

  private assertAuthorized(operator: ReplayOperator): void {
    if (!operator?.id || !AUTHORIZED_ROLES.has(operator.role)) {
      throw new Error('Unauthorized: operator role is not permitted to manage dead-letter jobs');
    }
  }
}

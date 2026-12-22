import crypto from 'crypto';
import type { AdminRole } from '../db/entities/AdminUser';
import { ForbiddenError } from '../utils/errors';

/**
 * Tamper-evident hash-chained security audit ledger with minimum retention
 * enforcement and role-based read access control (#1388).
 */

export const MIN_SECURITY_AUDIT_RETENTION_DAYS = 365;
export const AUDIT_READER_ROLES: ReadonlySet<AdminRole> = new Set(['admin', 'super_admin']);

export interface SecurityAuditEventInput {
  action: string;
  actorId: string;
  resourceId?: string;
  occurredAt?: Date;
  metadata?: Record<string, unknown>;
}

export interface ChainedSecurityAuditRecord {
  seq: number;
  action: string;
  actorId: string;
  resourceId: string | null;
  occurredAt: string;
  metadata: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

const GENESIS_HASH = '0'.repeat(64);

export function computeAuditEventHash(record: Omit<ChainedSecurityAuditRecord, 'hash'>): string {
  const canonical = JSON.stringify({
    seq: record.seq,
    action: record.action,
    actorId: record.actorId,
    resourceId: record.resourceId,
    occurredAt: record.occurredAt,
    metadata: record.metadata,
    prevHash: record.prevHash,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function assertCanReadSecurityAudit(role: AdminRole): void {
  if (!AUDIT_READER_ROLES.has(role)) {
    throw new ForbiddenError('Security audit records require admin or super_admin role.');
  }
}

export class TamperEvidentAuditLedger {
  private readonly records: ChainedSecurityAuditRecord[] = [];

  append(input: SecurityAuditEventInput): ChainedSecurityAuditRecord {
    const seq = this.records.length;
    const prevHash = seq === 0 ? GENESIS_HASH : this.records[seq - 1].hash;
    const base: Omit<ChainedSecurityAuditRecord, 'hash'> = {
      seq,
      action: input.action,
      actorId: input.actorId,
      resourceId: input.resourceId ?? null,
      occurredAt: (input.occurredAt ?? new Date()).toISOString(),
      metadata: input.metadata ?? {},
      prevHash,
    };
    const record: ChainedSecurityAuditRecord = {
      ...base,
      hash: computeAuditEventHash(base),
    };
    this.records.push(record);
    return record;
  }

  list(role: AdminRole): readonly ChainedSecurityAuditRecord[] {
    assertCanReadSecurityAudit(role);
    return this.records.map((r) => ({ ...r, metadata: { ...r.metadata } }));
  }

  verifyChain(): { valid: true } | { valid: false; brokenAtSeq: number; reason: string } {
    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      if (rec.seq !== i) {
        return { valid: false, brokenAtSeq: i, reason: 'sequence_gap' };
      }
      if (rec.prevHash !== expectedPrev) {
        return { valid: false, brokenAtSeq: i, reason: 'broken_prev_hash' };
      }
      const { hash, ...withoutHash } = rec;
      if (computeAuditEventHash(withoutHash) !== hash) {
        return { valid: false, brokenAtSeq: i, reason: 'hash_mismatch' };
      }
      expectedPrev = hash;
    }
    return { valid: true };
  }

  /**
   * Returns whether a record is eligible for archival/purge without violating the
   * minimum security audit retention policy (default 365 days).
   */
  isRetentionExpired(
    record: Pick<ChainedSecurityAuditRecord, 'occurredAt'>,
    now: Date = new Date(),
    retentionDays: number = MIN_SECURITY_AUDIT_RETENTION_DAYS,
  ): boolean {
    const minDays = Math.max(retentionDays, MIN_SECURITY_AUDIT_RETENTION_DAYS);
    const ageMs = now.getTime() - Date.parse(record.occurredAt);
    return ageMs >= minDays * 24 * 60 * 60 * 1000;
  }
}

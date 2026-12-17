# Audited Dead-Letter Job Replay Controls

**Owner:** Platform & SRE Operations Team  
**Implementation:** `packages/backend/src/services/deadLetterReplayControl.ts`

## Controls

- **Authorization:** Only `ops_admin` and `sre_operator` roles can inspect dead-letter jobs, trigger replays, or read replay history.
- **Eligibility:** Non-retryable jobs (`eligibleForReplay: false`) and already-replayed jobs cannot be replayed.
- **Idempotency:** Every replay requires an `idempotencyKey`. Repeating `(jobId, idempotencyKey)` returns the original `ReplayAuditEntry` with `deduplicated: true` without re-executing the job.
- **Audit History:** Both succeeded and failed replay attempts append an immutable `ReplayAuditEntry` recording `operatorId`, `operatorRole`, `idempotencyKey`, `outcome`, and `replayedAt`.

import {
  assertCanReadSecurityAudit,
  MIN_SECURITY_AUDIT_RETENTION_DAYS,
  TamperEvidentAuditLedger,
} from '../src/services/securityAuditRetention';

describe('Tamper-evident retention for security audit events (#1388)', () => {
  it('chains SHA-256 hashes and detects silent alteration', () => {
    const ledger = new TamperEvidentAuditLedger();
    const r0 = ledger.append({ action: 'role_changed', actorId: 'admin-1', resourceId: 'u-1' });
    const r1 = ledger.append({ action: 'key_rotated', actorId: 'admin-1', resourceId: 'wh-1' });
    expect(r1.prevHash).toBe(r0.hash);
    expect(ledger.verifyChain()).toEqual({ valid: true });

    // Simulate silent tampering of stored record
    (ledger as any).records[0].action = 'tampered_action';
    expect(ledger.verifyChain()).toEqual({
      valid: false,
      brokenAtSeq: 0,
      reason: 'hash_mismatch',
    });
  });

  it('enforces minimum 365-day retention and admin-only read controls', () => {
    const ledger = new TamperEvidentAuditLedger();
    const rec = ledger.append({
      action: 'login_failed',
      actorId: 'system',
      occurredAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(ledger.isRetentionExpired(rec, new Date('2026-06-01T00:00:00.000Z'), 30)).toBe(false);
    expect(
      ledger.isRetentionExpired(
        rec,
        new Date('2027-01-02T00:00:00.000Z'),
        MIN_SECURITY_AUDIT_RETENTION_DAYS,
      ),
    ).toBe(true);

    expect(() => assertCanReadSecurityAudit('support')).toThrow(/admin or super_admin/);
    expect(ledger.list('admin')).toHaveLength(1);
  });
});

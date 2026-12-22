import {
  requiresStepUpVerification,
  verifyStepUpProof,
  requireStepUpVerification,
} from '../stepUpVerification';

describe('Step-up verification for sensitive profile changes (#1386)', () => {
  const wallet = 'GABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZA';

  it('skips step-up for non-sensitive profile updates and requires it for sensitive fields', () => {
    expect(requiresStepUpVerification({ displayName: 'Ada' })).toBe(false);
    expect(requiresStepUpVerification({ recoveryEmail: 'ada@example.com' })).toBe(true);
    expect(requiresStepUpVerification({ walletAddress: wallet })).toBe(true);
  });

  it('accepts fresh matching proof and rejects stale or mismatched proof', () => {
    const now = Date.parse('2026-12-17T18:00:00.000Z');
    expect(
      verifyStepUpProof(
        { walletAddress: wallet, challengeId: 'ch-1', verifiedAt: now - 60_000 },
        { expectedWallet: wallet, now },
      ),
    ).toEqual({ allowed: true });

    expect(
      verifyStepUpProof(
        { walletAddress: wallet, challengeId: 'ch-1', verifiedAt: now - 10 * 60_000 },
        { expectedWallet: wallet, now },
      ),
    ).toEqual({ allowed: false, reason: 'EXPIRED_PROOF' });

    expect(
      verifyStepUpProof(
        { walletAddress: 'GOTHER', challengeId: 'ch-1', verifiedAt: now },
        { expectedWallet: wallet, now },
      ),
    ).toEqual({ allowed: false, reason: 'WALLET_MISMATCH' });
  });

  it('returns 403 STEP_UP_REQUIRED from middleware when proof is missing', () => {
    const mw = requireStepUpVerification();
    const req: any = { user: { walletAddress: wallet }, body: { recoveryPhone: '+15550001111' } };
    const res: any = {
      statusCode: 200,
      payload: null,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.payload = body;
        return this;
      },
    };
    const next = jest.fn();
    mw(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.payload.error.code).toBe('STEP_UP_REQUIRED');
  });
});

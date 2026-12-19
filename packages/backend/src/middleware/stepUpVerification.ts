import type { Request, Response, NextFunction } from 'express';

/**
 * Step-up verification guard for security-sensitive traveler profile mutations (#1386).
 *
 * Modifying wallet bindings, recovery contacts, MFA settings, or payout
 * destinations requires a recent account-control re-verification proof
 * (default freshness window: 5 minutes).
 */

export const SENSITIVE_PROFILE_FIELDS = [
  'walletAddress',
  'recoveryEmail',
  'recoveryPhone',
  'mfaEnabled',
  'payoutAddress',
] as const;

export const DEFAULT_STEP_UP_MAX_AGE_MS = 5 * 60 * 1000;

export interface StepUpProof {
  walletAddress: string;
  challengeId: string;
  verifiedAt: string | number;
}

export interface StepUpCheckResult {
  allowed: boolean;
  reason?: 'MISSING_PROOF' | 'WALLET_MISMATCH' | 'EXPIRED_PROOF' | 'INVALID_PROOF';
}

export function requiresStepUpVerification(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return SENSITIVE_PROFILE_FIELDS.some(
    (field) => Object.prototype.hasOwnProperty.call(record, field) && record[field] !== undefined,
  );
}

export function verifyStepUpProof(
  proof: StepUpProof | null | undefined,
  opts: { expectedWallet: string; maxAgeMs?: number; now?: number },
): StepUpCheckResult {
  if (!proof) {
    return { allowed: false, reason: 'MISSING_PROOF' };
  }
  const challengeId = String(proof.challengeId ?? '').trim();
  const wallet = String(proof.walletAddress ?? '').trim();
  if (!challengeId || !wallet) {
    return { allowed: false, reason: 'INVALID_PROOF' };
  }
  if (wallet !== opts.expectedWallet) {
    return { allowed: false, reason: 'WALLET_MISMATCH' };
  }
  const verifiedMs =
    typeof proof.verifiedAt === 'number' ? proof.verifiedAt : Date.parse(String(proof.verifiedAt));
  if (!Number.isFinite(verifiedMs)) {
    return { allowed: false, reason: 'INVALID_PROOF' };
  }
  const now = opts.now ?? Date.now();
  const maxAgeMs = opts.maxAgeMs ?? DEFAULT_STEP_UP_MAX_AGE_MS;
  if (now - verifiedMs > maxAgeMs || verifiedMs - now > 30_000) {
    return { allowed: false, reason: 'EXPIRED_PROOF' };
  }
  return { allowed: true };
}

export const requireStepUpVerification = (maxAgeMs: number = DEFAULT_STEP_UP_MAX_AGE_MS) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!requiresStepUpVerification(req.body)) {
      next();
      return;
    }

    const expectedWallet = req.user?.walletAddress;
    if (!expectedWallet) {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' },
      });
      return;
    }

    const proof = (req.body as { stepUpProof?: StepUpProof })?.stepUpProof;
    const result = verifyStepUpProof(proof, { expectedWallet, maxAgeMs });
    if (!result.allowed) {
      res.status(403).json({
        success: false,
        error: {
          code: 'STEP_UP_REQUIRED',
          reason: result.reason,
          message: 'Recent step-up verification is required to modify sensitive profile fields.',
        },
      });
      return;
    }

    next();
  };
};

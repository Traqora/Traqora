// @ts-ignore
import { Router, Request, Response, NextFunction } from 'express';
import { AuthService } from '../../services/authService';
import { TwoFactorService } from '../../services/twoFactorService';
import { requireAuth } from '../../middleware/authMiddleware';
import { AppDataSource } from '../../db/dataSource';
import { User } from '../../db/entities/User';
import { UnauthorizedError, BadRequestError, NotFoundError } from '../../utils/errors';
import { ConflictError } from '../../utils/errors';
import { auditLog } from '../../middleware/audit';
import { validateRequest } from '../../middleware/validationMiddleware';

// @ts-ignore
import type { Router as ExpressRouter } from 'express';

export const authRoutes = Router();

const getAuthService = () => new AuthService(AppDataSource);
const getTwoFactorService = () => new TwoFactorService(AppDataSource.getRepository(User));
const auditLoginAttempt = auditLog({
    action: (_req, res) => res.locals.auditAction ?? (res.statusCode === 409
        ? 'wallet_binding_conflict'
        : res.statusCode >= 200 && res.statusCode < 300 ? 'login_success' : 'login_failure'),
    resource: 'traveler_auth',
    includeFailures: true,
    getResourceId: (req) => typeof req.body?.walletAddress === 'string' ? req.body.walletAddress : null,
    getDetails: (_req, res) => ({ statusCode: res.statusCode }),
});
const auditRecoveryAttempt = auditLog({
    action: (_req, res) => res.statusCode >= 200 && res.statusCode < 300
        ? 'account_recovery_success' : 'account_recovery_failure',
    resource: 'traveler_account_recovery',
    includeFailures: true,
    getResourceId: (req) => typeof req.body?.walletAddress === 'string' ? req.body.walletAddress : null,
    getDetails: (_req, res) => ({ statusCode: res.statusCode }),
});

authRoutes.post('/challenge', validateRequest('/api/v1/auth/challenge'), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress } = req.body;
        const authService = getAuthService();
        const result = await authService.generateChallenge(walletAddress);
        res.json(result);
    } catch (err: any) {
        next(err);
    }
});

authRoutes.post('/verify', validateRequest('/api/v1/auth/verify'), auditLoginAttempt, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, signature, walletType } = req.body;
        const authService = getAuthService();

        // Auth errors should generally result in 401
        try {
            const result = await authService.verifySignature(walletAddress, signature, walletType);
            const { accountCreated, ...tokens } = result;
            res.locals.auditAction = accountCreated ? 'account_created' : 'login_success';
            res.json(tokens);
        } catch (authErr: any) {
            if (
                authErr.message.includes('Invalid signature') ||
                authErr.message.includes('Nonce missing or expired') ||
                authErr.message.includes('Unsupported wallet')
            ) {
                next(new UnauthorizedError(authErr.message));
            } else if (authErr.message === 'WALLET_BINDING_CONFLICT') {
                next(new ConflictError('Wallet address is already associated with an account'));
            } else if (authErr.message === 'TWO_FACTOR_REQUIRED') {
                res.status(200).json({ requiresTwoFactor: true, walletAddress });
            } else {
                next(authErr);
            }
        }
    } catch (err: any) {
        next(err);
    }
});

// Complete login with 2FA token
authRoutes.post('/verify-2fa', validateRequest('/api/v1/auth/verify-2fa'), auditLoginAttempt, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, token, isBackupCode } = req.body;
        const authService = getAuthService();

        try {
            const result = await authService.verifyTwoFactorAndIssueTokens(
                walletAddress,
                token,
                isBackupCode || false
            );
            res.json(result);
        } catch {
            next(new UnauthorizedError('Verification could not be completed'));
        }
    } catch (err: any) {
        next(err);
    }
});

authRoutes.post('/recover', validateRequest('/api/v1/auth/recover'), auditRecoveryAttempt, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, recoveryCode } = req.body;
        const authService = getAuthService();
        const result = await authService.verifyTwoFactorAndIssueTokens(walletAddress, recoveryCode, true);
        res.json(result);
    } catch {
        next(new UnauthorizedError('Recovery could not be completed'));
    }
});

authRoutes.post('/refresh', validateRequest('/api/v1/auth/refresh'), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { refreshToken } = req.body;
        const authService = getAuthService();

        const result = await authService.refreshTokens(refreshToken);
        res.json(result);
    } catch (err: any) {
        next(new UnauthorizedError(err.message));
    }
});

authRoutes.post('/logout', requireAuth, auditLog({ action: 'logout', resource: 'traveler_auth' }), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const authService = getAuthService();
        await authService.logout(walletAddress);
        res.json({ message: 'Logged out successfully' });
    } catch (err) {
        next(err);
    }
});

// 2FA Setup - Generate secret and QR code
authRoutes.post('/2fa/setup', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const twoFactorService = getTwoFactorService();
        const result = await twoFactorService.generateTwoFactorSetup(walletAddress);
        res.json(result);
    } catch (err: any) {
        next(err);
    }
});

// Biometric registration begin
authRoutes.post('/biometric/register/begin', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const authService = getAuthService();
        const options = await authService.generateBiometricRegistrationOptions(walletAddress);
        res.json(options);
    } catch (err: any) {
        next(err);
    }
});

// 2FA Enable - Verify TOTP token and enable 2FA
authRoutes.post('/2fa/enable', requireAuth, auditLog({ action: 'mfa_enabled', resource: 'traveler_mfa' }), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const { token } = req.body;
        if (!token) {
            throw new BadRequestError('Token is required');
        }
        const twoFactorService = getTwoFactorService();
        await twoFactorService.enableTwoFactor(walletAddress, token);
        res.json({ message: '2FA enabled successfully' });
    } catch (err: any) {
        if (err.message.includes('Invalid TOTP token')) {
            next(new BadRequestError(err.message));
        } else {
            next(err);
        }
    }
});

// 2FA Verify - Verify TOTP token during login
authRoutes.post('/2fa/verify', auditLog({
    action: (_req, res) => res.statusCode >= 200 && res.statusCode < 300 ? 'mfa_verification_success' : 'mfa_verification_failure',
    resource: 'traveler_mfa',
    includeFailures: true,
    getResourceId: (req) => typeof req.body?.walletAddress === 'string' ? req.body.walletAddress : null,
    getDetails: (_req, res) => ({ statusCode: res.statusCode }),
}), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, token } = req.body;
        if (!walletAddress || !token) {
            throw new BadRequestError('Wallet address and token are required');
        }
        const twoFactorService = getTwoFactorService();
        await twoFactorService.verifyTwoFactorToken(walletAddress, token);
        res.json({ verified: true });
    } catch (err: any) {
        if (err.message.includes('Invalid TOTP token') || err.message.includes('2FA not enabled')) {
            next(new UnauthorizedError('Verification could not be completed'));
        } else {
            next(err);
        }
    }
});

// 2FA Verify Backup Code
authRoutes.post('/2fa/verify-backup', auditLog({
    action: (_req, res) => res.statusCode >= 200 && res.statusCode < 300 ? 'mfa_verification_success' : 'mfa_verification_failure',
    resource: 'traveler_mfa',
    includeFailures: true,
    getResourceId: (req) => typeof req.body?.walletAddress === 'string' ? req.body.walletAddress : null,
    getDetails: (_req, res) => ({ statusCode: res.statusCode }),
}), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, code } = req.body;
        if (!walletAddress || !code) {
            throw new BadRequestError('Wallet address and backup code are required');
        }
        const twoFactorService = getTwoFactorService();
        await twoFactorService.verifyBackupCode(walletAddress, code);
        res.json({ verified: true, message: 'Backup code used. Please regenerate your backup codes.' });
    } catch (err: any) {
        if (err.message.includes('Invalid backup code') || err.message.includes('2FA not enabled')) {
            next(new UnauthorizedError('Verification could not be completed'));
        } else {
            next(err);
        }
    }
});

// 2FA Disable
authRoutes.post('/2fa/disable', requireAuth, auditLog({ action: 'mfa_disabled', resource: 'traveler_mfa' }), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const twoFactorService = getTwoFactorService();
        await twoFactorService.disableTwoFactor(walletAddress);
        res.json({ message: '2FA disabled successfully' });
    } catch (err: any) {
        next(err);
    }
});

// Biometric registration complete
authRoutes.post('/biometric/register/complete', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const { credential, deviceName } = req.body;
        if (!credential) {
            throw new BadRequestError('Credential data is required');
        }
        const authService = getAuthService();
        const result = await authService.registerBiometricCredential(
            walletAddress,
            credential,
            deviceName
        );
        res.json({ credential: result });
    } catch (err: any) {
        next(err);
    }
});

// 2FA Regenerate Backup Codes
authRoutes.post('/2fa/regenerate-backup-codes', requireAuth, auditLog({ action: 'mfa_backup_codes_regenerated', resource: 'traveler_mfa' }), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const twoFactorService = getTwoFactorService();
        const newBackupCodes = await twoFactorService.regenerateBackupCodes(walletAddress);
        res.json({ backupCodes: newBackupCodes });
    } catch (err: any) {
        if (err.message.includes('2FA not enabled')) {
            next(new BadRequestError(err.message));
        } else {
            next(err);
        }
    }
});

// Biometric authentication begin
authRoutes.post('/biometric/authenticate/begin', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress } = req.body;
        if (!walletAddress) {
            throw new BadRequestError('Wallet address is required');
        }
        const authService = getAuthService();
        const options = await authService.generateBiometricAuthenticationOptions(walletAddress);
        res.json(options);
    } catch (err: any) {
        if (err.message.includes('No biometric credentials')) {
            next(new NotFoundError(err.message));
        } else {
            next(err);
        }
    }
});

// 2FA Status
authRoutes.get('/2fa/status', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const twoFactorService = getTwoFactorService();
        const isEnabled = await twoFactorService.isTwoFactorEnabled(walletAddress);
        res.json({ enabled: isEnabled });
    } catch (err: any) {
        next(err);
    }
});

// Biometric authentication complete
authRoutes.post('/biometric/authenticate/complete', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, assertion } = req.body;
        if (!walletAddress || !assertion) {
            throw new BadRequestError('Wallet address and assertion are required');
        }
        const authService = getAuthService();
        const result = await authService.verifyBiometricAssertion(walletAddress, assertion);

        const tokens = await authService.issueTokens(walletAddress, 'biometric');
        res.json({ ...result, ...tokens });
    } catch (err: any) {
        next(new UnauthorizedError(err.message));
    }
});

authRoutes.get('/biometric/credentials', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const authService = getAuthService();
        const credentials = await authService.getBiometricCredentials(walletAddress);
        res.json({ credentials });
    } catch (err: any) {
        next(err);
    }
});

authRoutes.delete('/biometric/credentials/:id', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const authService = getAuthService();
        await authService.removeBiometricCredential(req.params.id, walletAddress);
        res.json({ message: 'Credential removed successfully' });
    } catch (err: any) {
        next(err);
    }
});
authRoutes.post('/biometric/authorize-payment', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const walletAddress = req.user?.walletAddress;
        if (!walletAddress) {
            throw new UnauthorizedError();
        }
        const { assertion, amount, destination, description } = req.body;
        if (!assertion || !amount || !destination) {
            throw new BadRequestError('Assertion, amount, and destination are required');
        }
        const authService = getAuthService();
        const result = await authService.authorizePaymentWithBiometric(
            walletAddress,
            assertion,
            { amount, destination, description }
        );
        res.json(result);
    } catch (err: any) {
        next(err);
    }
});

authRoutes.post('/biometric/authenticate/fallback/begin', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress } = req.body;
        if (!walletAddress) {
            throw new BadRequestError('Wallet address is required');
        }
        const authService = getAuthService();
        const options = await authService.generateBiometricFallbackChallenge(walletAddress);
        res.json(options);
    } catch (err: any) {
        if (err.message.includes('No biometric credentials')) {
            next(new NotFoundError(err.message));
        } else {
            next(err);
        }
    }
});

authRoutes.post('/biometric/authenticate/fallback/complete', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { walletAddress, signature, walletType } = req.body;
        if (!walletAddress || !signature || !walletType) {
            throw new BadRequestError('Wallet address, signature, and wallet type are required');
        }
        const authService = getAuthService();
        const tokens = await authService.verifyBiometricFallback(walletAddress, signature, walletType);
        res.json(tokens);
    } catch (err: any) {
        if (
            err.message.includes('Fallback challenge missing') ||
            err.message.includes('Invalid fallback')
        ) {
            next(new UnauthorizedError(err.message));
        } else {
            next(err);
        }
    }
});


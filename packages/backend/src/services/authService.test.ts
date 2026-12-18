import { AuthService } from './authService';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { WalletAuthFactory } from './WalletSignatureAdapter';
import { requireAuth } from '../middleware/authMiddleware';
import { Account, Keypair, Memo, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import crypto from 'crypto';

describe('AuthService JWT Rotation Without Logout', () => {
    let authService: any;
    let mockRedis: any;
    let mockUserRepository: any;

    beforeEach(() => {
        mockRedis = {
            set: jest.fn().mockResolvedValue('OK'),
            get: jest.fn(),
            del: jest.fn().mockResolvedValue(1),
            quit: jest.fn().mockResolvedValue('OK'),
        };
        mockUserRepository = {
            findOne: jest.fn().mockResolvedValue({ walletAddress: 'G' + 'A'.repeat(55), walletType: 'freighter' }),
            create: jest.fn((user) => user),
            save: jest.fn(async (user) => user),
        };

        authService = new AuthService({} as any);
        authService['redis'] = mockRedis;
        authService['userRepository'] = mockUserRepository;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('happy path: refreshes valid tokens and rotates refresh token', async () => {
        const walletAddress = 'G' + 'A'.repeat(55);
        const oldRefreshToken = jwt.sign({ walletAddress }, config.jwtRefreshSecret, { subject: walletAddress });
        const oldHash = require('crypto').createHash('sha256').update(oldRefreshToken).digest('hex');

        mockRedis.get.mockResolvedValueOnce(oldHash);

        const result = await authService.refreshTokens(oldRefreshToken);

        expect(result).toHaveProperty('accessToken');
        expect(result).toHaveProperty('refreshToken');
        expect(result.refreshToken).not.toEqual(oldRefreshToken);
        expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });

    test('key failure mode: detects token reuse / replay and revokes session', async () => {
        const walletAddress = 'G' + 'A'.repeat(55);
        const staleRefreshToken = jwt.sign({ walletAddress }, config.jwtRefreshSecret, { subject: walletAddress });
        
        // Stored hash in Redis is different (already rotated)
        mockRedis.get.mockResolvedValueOnce('some_other_new_hash');

        await expect(authService.refreshTokens(staleRefreshToken)).rejects.toThrow(
            'Refresh token reuse detected. Session revoked.'
        );

        expect(mockRedis.del).toHaveBeenCalledWith(`auth:refresh:${walletAddress}`);
    });

    test('signs in a new traveler and issues verifiable access and refresh tokens', async () => {
        const walletAddress = 'G' + 'A'.repeat(55);
        const adapter = { verify: jest.fn().mockResolvedValue(true) };
        jest.spyOn(WalletAuthFactory, 'getAdapter').mockReturnValue(adapter as any);
        mockUserRepository.findOne.mockResolvedValueOnce(null);

        const challenge = await authService.generateChallenge(walletAddress);
        mockRedis.get.mockResolvedValueOnce(challenge.message);
        const result = await authService.verifySignature(walletAddress, 'signed-message', 'freighter');
        const accessPayload = jwt.verify(result.accessToken, config.jwtSecret) as jwt.JwtPayload;

        expect(challenge.message).toContain(challenge.nonce);
        expect(adapter.verify).toHaveBeenCalledWith(
            'signed-message',
            walletAddress,
            challenge.message,
            expect.any(String),
        );
        expect(mockUserRepository.create).toHaveBeenCalledWith(
            expect.objectContaining({ walletAddress, walletType: 'freighter' }),
        );
        expect(accessPayload.sub).toBe(walletAddress);
        expect(accessPayload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
        expect(jwt.verify(result.refreshToken, config.jwtRefreshSecret)).toBeTruthy();
    });

    test('rejects expired refresh tokens', async () => {

        const expiredToken = jwt.sign(
            { walletAddress },
            config.jwtRefreshSecret,
            { subject: walletAddress, expiresIn: -1 },
        );

        await expect(authService.refreshTokens(expiredToken)).rejects.toThrow(
            'Invalid or expired refresh token',
        );
        expect(mockRedis.get).not.toHaveBeenCalled();
    });

    test('rejects an expired access token at protected routes', async () => {
        const walletAddress = 'G' + 'A'.repeat(55);
        const expiredToken = jwt.sign(
            { walletAddress, walletType: 'freighter' },
            config.jwtSecret,
            { subject: walletAddress, expiresIn: -1 },
        );
        const req: any = {
            headers: { authorization: `Bearer ${expiredToken}` },
            method: 'GET',
            originalUrl: '/api/v1/users/me',
        };
        const res: any = {
            locals: { requestId: 'auth-expiry-test' },
            statusCode: 200,
            body: null,
            status(code: number) {
                this.statusCode = code;
                return this;
            },
            json(payload: unknown) {
                this.body = payload;
                return this;
            },
        };
        const next = jest.fn();

        await requireAuth(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(401);
        expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    test('logout invalidates the refresh session', async () => {
        const walletAddress = 'G' + 'A'.repeat(55);
        const refreshToken = jwt.sign(
            { walletAddress },
            config.jwtRefreshSecret,
            { subject: walletAddress },
        );
        const refreshHash = require('crypto').createHash('sha256').update(refreshToken).digest('hex');
        mockRedis.get.mockResolvedValueOnce(refreshHash);

        await authService.logout(walletAddress);
        mockRedis.get.mockResolvedValueOnce(null);

        await expect(authService.refreshTokens(refreshToken)).rejects.toThrow(
            'Refresh token reuse detected. Session revoked.',
        );
        expect(mockRedis.del).toHaveBeenCalledWith(`auth:refresh:${walletAddress}`);

    test('binds sign-in to a fresh domain, wallet, network, and expiring nonce', async () => {
        const keypair = Keypair.random();
        const walletAddress = keypair.publicKey();
        const challenge = await authService.generateChallenge(walletAddress);

        expect(challenge.message).toContain(`Domain: ${new URL(config.corsOrigin.split(',')[0].trim()).host}`);
        expect(challenge.message).toContain(`Wallet: ${walletAddress}`);
        expect(challenge.message).toContain(`Network: ${config.stellarNetwork}`);
        expect(challenge.message).toContain(`Nonce: ${challenge.nonce}`);
        expect(challenge.message).toContain('Expiration Time:');
        expect(mockRedis.set).toHaveBeenCalledWith(
            `auth:nonce:${walletAddress}`,
            challenge.message,
            'EX',
            config.nonceExpirySeconds,
        );

        const passphrase = config.stellarNetwork === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
        const transaction = new TransactionBuilder(new Account(walletAddress, '1'), {
            fee: '100',
            networkPassphrase: passphrase,
        })
            .addMemo(Memo.hash(crypto.createHash('sha256').update(challenge.message).digest('hex')))
            .setTimeout(30)
            .build();
        transaction.sign(keypair);
        mockRedis.get.mockResolvedValueOnce(challenge.message);

        const result = await authService.verifySignature(walletAddress, transaction.toXDR(), 'freighter');

        expect(result).toHaveProperty('accessToken');
        expect(mockRedis.del).toHaveBeenCalledWith(`auth:nonce:${walletAddress}`);
    });

    test('rejects a wallet challenge whose Redis nonce has expired', async () => {
        const walletAddress = Keypair.random().publicKey();
        mockRedis.get.mockResolvedValueOnce(null);

        await expect(
            authService.verifySignature(walletAddress, 'arbitrary-signature', 'freighter'),
        ).rejects.toThrow('Nonce missing or expired');
        expect(mockUserRepository.save).not.toHaveBeenCalled();
    });
});

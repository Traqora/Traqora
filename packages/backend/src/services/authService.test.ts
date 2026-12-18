import { Account, Keypair, Memo, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { requireAuth } from '../middleware/authMiddleware';
import { AuthService } from './authService';
import { WalletAuthFactory } from './WalletSignatureAdapter';

describe('AuthService', () => {
  let authService: AuthService;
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
      findOne: jest.fn().mockResolvedValue({
        walletAddress: 'G' + 'A'.repeat(55),
        walletType: 'freighter',
      }),
      create: jest.fn((user) => user),
      save: jest.fn(async (user) => user),
    };

    authService = new AuthService({} as any);
    (authService as any).redis = mockRedis;
    (authService as any).userRepository = mockUserRepository;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('refreshes valid tokens and rotates the refresh token', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const oldRefreshToken = jwt.sign({ walletAddress }, config.jwtRefreshSecret, { subject: walletAddress });
    const oldHash = crypto.createHash('sha256').update(oldRefreshToken).digest('hex');
    mockRedis.get.mockResolvedValueOnce(oldHash);

    const result = await authService.refreshTokens(oldRefreshToken);

    expect(result).toHaveProperty('accessToken');
    expect(result.refreshToken).not.toEqual(oldRefreshToken);
    expect(mockRedis.set).toHaveBeenCalledTimes(1);
  });

  test('detects refresh-token reuse and revokes the active session', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const staleToken = jwt.sign({ walletAddress }, config.jwtRefreshSecret, { subject: walletAddress });
    mockRedis.get.mockResolvedValueOnce('a-different-refresh-hash');

    await expect(authService.refreshTokens(staleToken)).rejects.toThrow('Refresh token reuse detected');
    expect(mockRedis.del).toHaveBeenCalledWith(`auth:refresh:${walletAddress}`);
  });

  test('rejects expired refresh tokens before consulting Redis', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const expiredToken = jwt.sign(
      { walletAddress },
      config.jwtRefreshSecret,
      { subject: walletAddress, expiresIn: -1 },
    );

    await expect(authService.refreshTokens(expiredToken)).rejects.toThrow('Invalid or expired refresh token');
    expect(mockRedis.get).not.toHaveBeenCalled();
  });

  test('rejects expired access tokens on protected requests', async () => {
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
      status(code: number) { this.statusCode = code; return this; },
      json(payload: unknown) { this.body = payload; return this; },
    };
    const next = jest.fn();

    await requireAuth(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  test('logout invalidates the refresh session', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const refreshToken = jwt.sign({ walletAddress }, config.jwtRefreshSecret, { subject: walletAddress });
    const refreshHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    mockRedis.get.mockResolvedValueOnce(refreshHash);

    await authService.logout(walletAddress);
    mockRedis.get.mockResolvedValueOnce(null);

    await expect(authService.refreshTokens(refreshToken)).rejects.toThrow('Refresh token reuse detected');
    expect(mockRedis.del).toHaveBeenCalledWith(`auth:refresh:${walletAddress}`);
  });

  test('issues tokens after successful sign-in and creates the wallet-keyed account once', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const adapter = { verify: jest.fn().mockResolvedValue(true) };
    jest.spyOn(WalletAuthFactory, 'getAdapter').mockReturnValue(adapter as any);
    mockUserRepository.findOne.mockResolvedValueOnce(null);

    const challenge = await authService.generateChallenge(walletAddress);
    mockRedis.get.mockResolvedValueOnce(challenge.message);
    const result = await authService.verifySignature(walletAddress, 'signed-message', 'freighter');
    const accessPayload = jwt.verify(result.accessToken, config.jwtSecret) as jwt.JwtPayload;

    expect(adapter.verify).toHaveBeenCalledWith('signed-message', walletAddress, challenge.message, expect.any(String));
    expect(mockUserRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ walletAddress, walletType: 'freighter' }),
    );
    expect(result.accountCreated).toBe(true);
    expect(accessPayload.sub).toBe(walletAddress);
    expect(jwt.verify(result.refreshToken, config.jwtRefreshSecret)).toBeTruthy();
  });

  test('creates an expiring challenge bound to domain, wallet, and network', async () => {
    const walletAddress = Keypair.random().publicKey();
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
  });

  test('verifies a valid wallet-signed transaction containing the challenge hash', async () => {
    const keypair = Keypair.random();
    const walletAddress = keypair.publicKey();
    const challenge = await authService.generateChallenge(walletAddress);
    const passphrase = config.stellarNetwork === 'mainnet' || config.stellarNetwork === 'production'
      ? Networks.PUBLIC
      : Networks.TESTNET;
    const memoHash = crypto.createHash('sha256').update(challenge.message).digest('hex');
    const transaction = new TransactionBuilder(new Account(walletAddress, '1'), {
      fee: '100',
      networkPassphrase: passphrase,
    })
      .addMemo(Memo.hash(memoHash))
      .setTimeout(30)
      .build();
    transaction.sign(keypair);
    mockRedis.get.mockResolvedValueOnce(challenge.message);

    const result = await authService.verifySignature(walletAddress, transaction.toXDR(), 'freighter');

    expect(result).toHaveProperty('accessToken');
    expect(mockRedis.del).toHaveBeenCalledWith(`auth:nonce:${walletAddress}`);
  });

  test('rejects malformed addresses and expired challenges', async () => {
    await expect(authService.generateChallenge('not-a-stellar-address')).rejects.toThrow('Invalid Stellar public key');
    const walletAddress = Keypair.random().publicKey();
    mockRedis.get.mockResolvedValueOnce(null);

    await expect(authService.verifySignature(walletAddress, 'signature', 'freighter')).rejects.toThrow('Nonce missing or expired');
    expect(mockUserRepository.save).not.toHaveBeenCalled();
  });

  test('recovers access with a single-use backup code', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const user = {
      walletAddress,
      walletType: 'freighter',
      twoFactorEnabled: true,
      backupCodes: [await bcrypt.hash('RECOVERY-CODE', 10)],
    };
    mockUserRepository.findOne.mockResolvedValue(user);

    const result = await authService.verifyTwoFactorAndIssueTokens(walletAddress, 'RECOVERY-CODE', true);

    expect(result).toHaveProperty('accessToken');
    expect(user.backupCodes).toHaveLength(0);
    expect(mockRedis.set).toHaveBeenCalledTimes(1);
  });

  test('rejects unknown accounts and invalid backup codes without issuing tokens', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    mockUserRepository.findOne.mockResolvedValueOnce(null);
    await expect(authService.verifyTwoFactorAndIssueTokens(walletAddress, 'INVALID', true)).rejects.toThrow('User not found');

    mockUserRepository.findOne.mockResolvedValue({
      walletAddress,
      walletType: 'freighter',
      twoFactorEnabled: true,
      backupCodes: [await bcrypt.hash('VALID-CODE', 10)],
    });
    await expect(authService.verifyTwoFactorAndIssueTokens(walletAddress, 'INVALID', true)).rejects.toThrow('Invalid backup code');
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  test('rejects a wallet address collision during account creation', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    jest.spyOn(WalletAuthFactory, 'getAdapter').mockReturnValue({ verify: jest.fn().mockResolvedValue(true) } as any);
    mockRedis.get.mockResolvedValueOnce('fresh-nonce');
    mockUserRepository.findOne.mockResolvedValueOnce(null);
    mockUserRepository.save.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));

    await expect(authService.verifySignature(walletAddress, 'signed-challenge', 'freighter')).rejects.toThrow('WALLET_BINDING_CONFLICT');
  });

  test('uses the existing account instead of reassigning its wallet address', async () => {
    const walletAddress = 'G' + 'A'.repeat(55);
    const user = { walletAddress, walletType: 'freighter' };
    jest.spyOn(WalletAuthFactory, 'getAdapter').mockReturnValue({ verify: jest.fn().mockResolvedValue(true) } as any);
    mockRedis.get.mockResolvedValueOnce('fresh-nonce');
    mockUserRepository.findOne.mockResolvedValueOnce(user);

    await authService.verifySignature(walletAddress, 'signed-challenge', 'freighter');

    expect(mockUserRepository.create).not.toHaveBeenCalled();
    expect(mockUserRepository.save).toHaveBeenCalledWith(user);
    expect(user.walletAddress).toBe(walletAddress);
  });
});
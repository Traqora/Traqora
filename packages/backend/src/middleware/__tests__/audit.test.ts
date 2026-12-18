jest.mock('../../db/dataSource', () => ({
  AppDataSource: { getRepository: jest.fn() },
  initDataSource: jest.fn().mockResolvedValue(undefined),
}));

import { AppDataSource } from '../../db/dataSource';
import { auditLog, redactFields } from '../audit';

describe('audit middleware', () => {
  it('persists failed authentication outcomes without retaining credential material', async () => {
    const repository: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((entry) => ({
        ...entry,
        generateLogHash: jest.fn(() => 'tamper-evident-hash'),
      })),
      save: jest.fn().mockResolvedValue(undefined),
    };
    (AppDataSource.getRepository as jest.Mock).mockReturnValue(repository);

    const walletAddress = 'G' + 'A'.repeat(55);
    const request: any = {
      method: 'POST',
      body: { walletAddress, signature: 'signed-xdr', refreshToken: 'refresh-secret', recoveryCode: 'backup-secret' },
      query: {},
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
      header: () => undefined,
    };
    let finish: (() => void) | undefined;
    const response: any = {
      statusCode: 401,
      locals: {},
      on: (event: string, listener: () => void) => {
        if (event === 'finish') finish = listener;
      },
    };
    const next = jest.fn();

    auditLog({
      action: (_req, res) => res.statusCode < 400 ? 'login_success' : 'login_failure',
      resource: 'traveler_auth',
      includeFailures: true,
      includeBody: true,
      getResourceId: (req) => req.body.walletAddress,
      getDetails: (_req, res) => ({ statusCode: res.statusCode }),
    })(request, response, next);
    finish?.();
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(next).toHaveBeenCalledTimes(1);
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({
      action: 'login_failure',
      resourceId: walletAddress,
      logHash: 'tamper-evident-hash',
    }));
    const savedEntry = repository.create.mock.calls[0][0];
    expect(savedEntry.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(savedEntry.createdAt).toBeInstanceOf(Date);
    const savedMetadata = savedEntry.metadata;
    expect(savedMetadata.body.signature).toBe('[REDACTED]');
    expect(savedMetadata.body.refreshToken).toBe('[REDACTED]');
    expect(savedMetadata.body.recoveryCode).toBe('[REDACTED]');
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  describe('redactFields', () => {
    it('should redact sensitive fields', () => {
      const input = { password: 'secret123', name: 'John', token: 'abc', signature: 'signed-xdr', nonce: 'one-time', recoveryCode: '12345678', code: '654321' };
      const result = redactFields(input);
      expect(result.password).toBe('[REDACTED]');
      expect(result.token).toBe('[REDACTED]');
      expect(result.signature).toBe('[REDACTED]');
      expect(result.nonce).toBe('[REDACTED]');
      expect(result.recoveryCode).toBe('[REDACTED]');
      expect(result.code).toBe('[REDACTED]');
      expect(result.name).toBe('John');
    });

    it('should redact nested sensitive fields', () => {
      const input = { user: { password: 'secret', email: 'test@test.com' } };
      const result = redactFields(input);
      expect((result.user as Record<string, unknown>).password).toBe('[REDACTED]');
      expect((result.user as Record<string, unknown>).email).toBe('test@test.com');
    });

    it('should handle null and undefined', () => {
      expect(redactFields({})).toEqual({});
    });

    it('should handle custom mask fields', () => {
      const input = { email: 'test@test.com', ssn: '123-45-6789' };
      const result = redactFields(input, ['email']);
      expect(result.email).toBe('[REDACTED]');
      expect(result.ssn).toBe('123-45-6789');
    });

    it('should handle arrays', () => {
      const input = { items: [{ password: 'secret' }, { name: 'test' }] };
      const result = redactFields(input);
      expect(result.items).toEqual([{ password: '[REDACTED]' }, { name: 'test' }]);
    });

    it('should handle case-insensitive matching', () => {
      const input = { Password: 'secret', API_KEY: 'key123', ApiKey: 'key456' };
      const result = redactFields(input);
      expect(result.Password).toBe('[REDACTED]');
      expect(result.API_KEY).toBe('[REDACTED]');
      expect(result.ApiKey).toBe('[REDACTED]');
    });
  });
});

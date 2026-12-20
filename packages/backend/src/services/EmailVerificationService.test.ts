import { EmailVerificationService } from './EmailVerificationService';

describe('EmailVerificationService', () => {
  let preferences: any;
  let repository: any;
  let deliveredCode: string;
  let sendCode: jest.Mock;
  let service: EmailVerificationService;

  beforeEach(() => {
    deliveredCode = '';
    preferences = {
      userId: 'G' + 'A'.repeat(55),
      email: null,
      emailVerified: false,
      emailVerificationAttempts: 0,
      emailVerificationRequestedAt: null,
      pendingEmail: null,
      emailVerificationTokenHash: null,
      emailVerificationExpiresAt: null,
    };
    repository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => Object.assign({}, preferences, value)),
      save: jest.fn(async (value) => value),
    };
    sendCode = jest.fn(async (_email: string, code: string) => {
      deliveredCode = code;
    });
    service = new EmailVerificationService(repository, sendCode);
  });

  it('sends a normalized address a one-time code without marking it verified', async () => {
    const expiresAt = await service.requestVerification(preferences.userId, '  Traveler@Example.com ');
    const saved = repository.save.mock.calls.at(-1)[0];

    expect(sendCode).toHaveBeenCalledWith('traveler@example.com', expect.stringMatching(/^\d{6}$/));
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(saved.pendingEmail).toBe('traveler@example.com');
    expect(saved.emailVerified).toBe(false);
    expect(saved.emailVerificationTokenHash).not.toBe(deliveredCode);
  });

  it('verifies the matching code once and promotes the pending address', async () => {
    await service.requestVerification(preferences.userId, 'Traveler@Example.com');
    const pending = repository.save.mock.calls.at(-1)[0];
    repository.findOne.mockResolvedValue(pending);

    await service.verify(preferences.userId, deliveredCode);

    expect(pending.email).toBe('traveler@example.com');
    expect(pending.emailVerified).toBe(true);
    expect(pending.pendingEmail).toBeNull();
    expect(pending.emailVerificationTokenHash).toBeNull();
  });

  it('rejects wrong codes and locks verification after five attempts', async () => {
    await service.requestVerification(preferences.userId, 'traveler@example.com');
    const pending = repository.save.mock.calls.at(-1)[0];
    repository.findOne.mockResolvedValue(pending);

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(service.verify(preferences.userId, '000000')).rejects.toThrow('Invalid or expired');
    }
    await expect(service.verify(preferences.userId, deliveredCode)).rejects.toThrow('Invalid or expired');
    expect(pending.emailVerified).toBe(false);
    expect(pending.emailVerificationAttempts).toBe(5);
  });

  it('expires codes and removes pending verification if delivery fails', async () => {
    await service.requestVerification(preferences.userId, 'traveler@example.com');
    const pending = repository.save.mock.calls.at(-1)[0];
    pending.emailVerificationExpiresAt = new Date(Date.now() - 1);
    repository.findOne.mockResolvedValue(pending);
    await expect(service.verify(preferences.userId, deliveredCode)).rejects.toThrow('Invalid or expired');

    sendCode.mockRejectedValueOnce(new Error('mail unavailable'));
    repository.findOne.mockResolvedValue(pending);
    pending.emailVerificationRequestedAt = new Date(Date.now() - 61_000);
    await expect(service.requestVerification(preferences.userId, 'new@example.com')).rejects.toThrow('mail unavailable');
    expect(pending.pendingEmail).toBeNull();
    expect(pending.emailVerificationTokenHash).toBeNull();
  });

  it('enforces a resend cooldown', async () => {
    await service.requestVerification(preferences.userId, 'traveler@example.com');
    const pending = repository.save.mock.calls.at(-1)[0];
    repository.findOne.mockResolvedValue(pending);

    await expect(service.requestVerification(preferences.userId, 'new@example.com')).rejects.toThrow('wait');
    expect(sendCode).toHaveBeenCalledTimes(1);
  });
});
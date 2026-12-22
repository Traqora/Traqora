import bcrypt from 'bcryptjs';
import { TwoFactorService } from './twoFactorService';

describe('TwoFactorService recovery codes', () => {
  let user: any;
  let repository: any;
  let service: TwoFactorService;

  beforeEach(async () => {
    user = {
      walletAddress: 'G' + 'A'.repeat(55),
      walletType: 'freighter',
      twoFactorEnabled: true,
      backupCodes: [await bcrypt.hash('ABCD1234', 10)],
    };
    repository = {
      findOne: jest.fn().mockResolvedValue(user),
      save: jest.fn(async (value) => value),
    };
    service = new TwoFactorService(repository);
  });

  it('accepts and consumes a matching recovery code exactly once', async () => {
    await expect(service.verifyBackupCode(user.walletAddress, 'ABCD1234')).resolves.toBe(true);
    expect(user.backupCodes).toHaveLength(0);
    expect(repository.save).toHaveBeenCalledWith(user);
    await expect(service.verifyBackupCode(user.walletAddress, 'ABCD1234')).rejects.toThrow('Invalid backup code');
  });

  it('rejects invalid codes and unknown accounts without changing stored codes', async () => {
    await expect(service.verifyBackupCode(user.walletAddress, 'BADCODE')).rejects.toThrow('Invalid backup code');
    expect(user.backupCodes).toHaveLength(1);

    repository.findOne.mockResolvedValueOnce(null);
    await expect(service.verifyBackupCode('G' + 'B'.repeat(55), 'ABCD1234')).rejects.toThrow('2FA not enabled');
  });
});
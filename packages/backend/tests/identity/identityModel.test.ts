import { getMetadataArgsStorage } from 'typeorm';
import { encryptionTransformer } from '../../src/utils/encryption';
import { Passenger } from '../../src/db/entities/Passenger';
import { User } from '../../src/db/entities/User';

describe('v1 wallet account identity (#1028)', () => {
  it('uses walletAddress as the user primary key and has no email account key', () => {
    const userColumns = getMetadataArgsStorage().columns.filter((column) => column.target === User);
    const walletAddress = userColumns.find((column) => column.propertyName === 'walletAddress');

    expect(walletAddress?.options.primary).toBe(true);
    expect(userColumns.some((column) => column.propertyName === 'email')).toBe(false);
  });

  it('stores passenger email separately with the encryption transformer', () => {
    const email = getMetadataArgsStorage().columns.find(
      (column) => column.target === Passenger && column.propertyName === 'email',
    );

    expect(email?.options.transformer).toBe(encryptionTransformer);
  });
});
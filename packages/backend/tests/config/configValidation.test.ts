import { validateConfig } from '../../src/config/configValidation';

const validLocalConfig = () => ({
  environment: 'development',
  stellarNetwork: 'testnet',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
  contracts: {
    booking: 'DEFAULT_ID',
    airline: 'DEFAULT_ID',
    refund: 'DEFAULT_ID',
    loyalty: 'DEFAULT_ID',
    governance: 'DEFAULT_ID',
    token: 'DEFAULT_ID',
    flightRegistry: 'DEFAULT_ID',
  },
  databaseUrl: 'sqlite::memory:',
  redisUrl: 'redis://localhost:6379',
  jwtSecret: 'local-access-secret-with-at-least-32-characters',
  jwtRefreshSecret: 'local-refresh-secret-with-at-least-32-characters',
  adminApiKey: 'local-admin-key-long-enough',
  encryptionKey: 'local-encryption-key-with-at-least-32-characters',
});

describe('validateConfig', () => {
  it('accepts a complete local config with undeployed contract placeholders', () => {
    const config = validateConfig(validLocalConfig(), 'development');

    expect(config.port).toBe(3001);
    expect(config.contracts.booking).toBe('DEFAULT_ID');
  });

  it('reports the environment variable name for malformed values without echoing them', () => {
    const invalidSecret = 'short-secret';
    const input = { ...validLocalConfig(), jwtSecret: invalidSecret };

    expect(() => validateConfig(input, 'development')).toThrow('JWT_SECRET');
    expect(() => validateConfig(input, 'development')).toThrow('at least 32 characters');
    try {
      validateConfig(input, 'development');
    } catch (error) {
      expect((error as Error).message).not.toContain(invalidSecret);
    }
  });

  it('rejects a database URL with no host and identifies DATABASE_URL', () => {
    const input = { ...validLocalConfig(), databaseUrl: 'postgres://' };

    expect(() => validateConfig(input, 'development')).toThrow('DATABASE_URL');
    expect(() => validateConfig(input, 'development')).toThrow('valid sqlite:, postgres://');
  });

  it('rejects a Redis URL with no host and identifies REDIS_URL', () => {
    const input = { ...validLocalConfig(), redisUrl: 'redis:///' };

    expect(() => validateConfig(input, 'development')).toThrow('REDIS_URL');
    expect(() => validateConfig(input, 'development')).toThrow('valid redis:// or rediss:// URL');
  });

  it('rejects missing deployed contract IDs in production with their variable names', () => {
    expect(() => validateConfig(validLocalConfig(), 'production')).toThrow('BOOKING_CONTRACT_ID');
  });

  it('rejects malformed contract IDs in development with their variable names', () => {
    const input = { ...validLocalConfig(), contracts: { ...validLocalConfig().contracts, booking: 'not-a-contract' } };

    expect(() => validateConfig(input, 'development')).toThrow('BOOKING_CONTRACT_ID');
  });
});
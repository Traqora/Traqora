'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEnvFile, validateLocalConfig } = require('../check-local-env');

const validConfig = {
  DATABASE_URL: 'postgres://localhost:5432/traqora',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'local-access-secret-with-at-least-32-characters',
  JWT_REFRESH_SECRET: 'local-refresh-secret-with-at-least-32-characters',
  ADMIN_API_KEY: 'local-admin-key-long-enough',
  ENCRYPTION_KEY: 'local-encryption-key-with-at-least-32-characters',
};

test('parses dotenv assignments without exposing their values', () => {
  assert.deepEqual(parseEnvFile('# note\nexport REDIS_URL="redis://localhost:6379"\nJWT_SECRET=private-value # local'), {
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'private-value',
  });
});

test('accepts a complete local configuration', () => {
  assert.deepEqual(validateLocalConfig(validConfig), { missing: [], invalid: [] });
});

test('reports missing and invalid variable names without returning secret values', () => {
  const secretValue = 'tiny-secret';
  const result = validateLocalConfig({
    ...validConfig,
    DATABASE_URL: 'postgres://',
    JWT_SECRET: secretValue,
    REDIS_URL: 'redis:///',
    ENCRYPTION_KEY: '',
  });

  assert.deepEqual(result, {
    missing: ['ENCRYPTION_KEY'],
    invalid: ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET'],
  });
  assert.equal(JSON.stringify(result).includes(secretValue), false);
});
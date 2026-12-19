import { ZodIssue } from 'zod';
import { configSchema, Config } from './schema';
import { validateStellarConfiguration } from './stellarNetwork';

const CONFIG_ENV_NAMES: Record<string, string> = {
  port: 'PORT',
  environment: 'NODE_ENV',
  corsOrigin: 'CORS_ORIGIN',
  stellarNetwork: 'STELLAR_NETWORK',
  stellarSecretKey: 'STELLAR_SECRET_KEY',
  horizonUrl: 'HORIZON_URL',
  sorobanRpcUrl: 'SOROBAN_RPC_URL',
  'contracts.booking': 'BOOKING_CONTRACT_ID',
  'contracts.airline': 'AIRLINE_CONTRACT_ID',
  'contracts.refund': 'REFUND_CONTRACT_ID',
  'contracts.loyalty': 'LOYALTY_CONTRACT_ID',
  'contracts.governance': 'GOVERNANCE_CONTRACT_ID',
  'contracts.token': 'TOKEN_CONTRACT_ID',
  'contracts.flightRegistry': 'FLIGHT_REGISTRY_CONTRACT_ID',
  databaseUrl: 'DATABASE_URL',
  redisUrl: 'REDIS_URL',
  jwtSecret: 'JWT_SECRET',
  jwtExpiresIn: 'JWT_EXPIRES_IN',
  jwtRefreshSecret: 'JWT_REFRESH_SECRET',
  jwtRefreshExpiresIn: 'JWT_REFRESH_EXPIRES_IN',
  adminApiKey: 'ADMIN_API_KEY',
  encryptionKey: 'ENCRYPTION_KEY',
  clientId: 'AMADEUS_CLIENT_ID',
  clientSecret: 'AMADEUS_CLIENT_SECRET',
  baseUrl: 'AMADEUS_BASE_URL',
};

function envNameForPath(path: PropertyKey[]): string {
  const key = path.join('.');
  if (CONFIG_ENV_NAMES[key]) return CONFIG_ENV_NAMES[key];

  const lastPart = String(path[path.length - 1] ?? 'configuration');
  return lastPart.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}

export function formatConfigIssues(issues: readonly ZodIssue[]): string {
  const messages = issues.map((issue) => `${envNameForPath(issue.path)}: ${issue.message}`);
  return `Invalid environment configuration: ${messages.join('; ')}`;
}

export function validateConfig(input: unknown, environment?: string): Config {
  const result = configSchema.safeParse(input);
  if (!result.success) {
    throw new Error(formatConfigIssues(result.error.issues));
  }

  const config = result.data;
  const stellarIssues = validateStellarConfiguration({
    stellarNetwork: config.stellarNetwork,
    horizonUrl: config.horizonUrl,
    sorobanRpcUrl: config.sorobanRpcUrl,
    contractIds: config.contracts,
    requireContractIds: environment === 'production' || environment === 'staging',
  });

  if (stellarIssues.length > 0) {
    throw new Error(`Invalid Stellar configuration: ${stellarIssues.map((issue) => issue.message).join(' ')}`);
  }

  return config;
}
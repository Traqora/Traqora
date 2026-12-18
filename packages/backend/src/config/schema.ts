import { z } from 'zod';
import { DEFAULT_TRACING_SAMPLER, TRACING_SAMPLERS } from './tracing-samplers';

const isValidDatabaseUrl = (value: string): boolean => {
  if (/^sqlite:/i.test(value)) return value.length > 'sqlite:'.length;

  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname.length > 0;
  } catch {
    return false;
  }
};

const isValidRedisUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return ['redis:', 'rediss:'].includes(url.protocol) && url.hostname.length > 0;
  } catch {
    return false;
  }
};

export const configSchema = z.object({
  port: z.number().int().min(1).max(65535).default(3001),
  environment: z.enum(['development', 'staging', 'production', 'test']).default('development'),
  corsOrigin: z.string().url().default('http://localhost:3000'),
  trustProxy: z.boolean().default(false),

  stellarNetwork: z.enum(['production', 'mainnet', 'testnet', 'standalone']).default('testnet'),
  stellarSecretKey: z.string().optional().refine(
    (v) => !v || /^S[A-Z0-9]{55}$/.test(v),
    'Invalid Stellar secret key format'
  ),
  horizonUrl: z.string().url(),
  sorobanRpcUrl: z.string().url(),

  contracts: z.object({
    booking: z.string().min(1),
    airline: z.string().min(1),
    refund: z.string().min(1),
    loyalty: z.string().min(1),
    governance: z.string().min(1),
    token: z.string().min(1),
    flightRegistry: z.string().min(1),
  }),

  databaseUrl: z.string().min(1, "Database URL is required").refine(
    isValidDatabaseUrl,
    'Must be a valid sqlite:, postgres://, or postgresql:// URL',
  ),
  redisUrl: z.string().refine(isValidRedisUrl, 'Must be a valid redis:// or rediss:// URL'),
  // Comma-separated host:port list (e.g. "localhost:7000,localhost:7001").
  // When set, cache clients connect in Redis Cluster mode instead of to the
  // single-node redisUrl (issue #335).
  redisClusterNodes: z.string().optional(),
  mongoUrl: z.string().optional(),

  jwtSecret: z.string().min(32, "JWT secret must be at least 32 characters"),
  jwtExpiresIn: z.string().regex(/^\d+[smhd]$/i, 'Must be a valid duration like 1h, 30m, 7d').default('1h'),
  jwtRefreshSecret: z.string().min(32, "JWT refresh secret must be at least 32 characters"),
  jwtRefreshExpiresIn: z.string().regex(/^\d+[smhd]$/i, 'Must be a valid duration like 1h, 30m, 7d').default('7d'),
  
  adminApiKey: z.string().min(12, "Admin API key must be at least 12 characters"),
  encryptionKey: z.string().min(32, "Encryption key must be at least 32 characters").default('dev-encryption-key-at-least-32-chars-long'),

  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  auditLogEnabled: z.boolean().default(false),
  nonceExpirySeconds: z.number().int().positive().default(300),

  enableTracing: z.boolean().default(false),
  otelServiceName: z.string().min(1).default('traqora-backend'),
  otelServiceVersion: z.string().min(1).default('0.1.0'),
  otlpTraceUrl: z.string().url().default('http://localhost:4318/v1/traces'),
  otlpTraceHeaders: z.string().optional(),
  tracingSampleRate: z.number().min(0).max(1).default(1),
  // Sampler strategy, keyed to the standard OTEL_TRACES_SAMPLER values.
  tracingSampler: z.enum(TRACING_SAMPLERS).default(DEFAULT_TRACING_SAMPLER),

  sentryDsn: z.string().optional(),
  sentryTracesSampleRate: z.number().min(0).max(1).default(0.1),
  sentryProfilesSampleRate: z.number().min(0).max(1).default(0.1),

  rateLimitMax: z.number().int().positive().default(1000),
  rateLimitWindowSec: z.number().int().positive().default(60),
  rateLimitPublicMax: z.number().int().positive().default(100),
  rateLimitUserMax: z.number().int().positive().default(300),
  rateLimitPremiumMax: z.number().int().positive().default(1000),
  ddosBurstMax: z.number().int().positive().default(250),
  ddosBurstWindowSec: z.number().int().positive().default(60),
  rateLimitBlockDurationSec: z.number().int().positive().default(900),
  rateLimitBlockAfterViolations: z.number().int().positive().default(5),
  captchaAfterViolations: z.number().int().positive().default(3),
  useCloudflareHeaders: z.boolean().default(false),

  rateLimitFreePerMin: z.number().int().positive().default(100),
  rateLimitFreePerHr: z.number().int().positive().default(1000),
  rateLimitFreeBurst: z.number().int().positive().default(20),
  rateLimitProPerMin: z.number().int().positive().default(500),
  rateLimitProPerHr: z.number().int().positive().default(5000),
  rateLimitProBurst: z.number().int().positive().default(100),
  rateLimitEntPerMin: z.number().int().positive().default(2000),
  rateLimitEntPerHr: z.number().int().positive().default(20000),
  rateLimitEntBurst: z.number().int().positive().default(400),

  flightSearchCacheTtlSeconds: z.number().int().positive().default(300),
  flightRegistryCacheTtlSeconds: z.number().int().nonnegative().default(60),
  apiResponseCacheTtlSeconds: z.number().int().positive().default(60),
  oracleRateCacheTtlSeconds: z.number().int().positive().default(60),

  sendgridApiKey: z.string().optional(),
  firebaseServiceAccount: z.string().optional(),
  twilioAccountSid: z.string().optional(),
  twilioAuthToken: z.string().optional(),
  twilioPhoneNumber: z.string().optional(),

  // Email (SMTP) and SMS provider configuration
  emailProvider: z.enum(['smtp', 'sendgrid', 'none']).default('none'),
  smtpHost: z.string().optional(),
  smtpPort: z.number().int().positive().default(587),
  smtpSecure: z.boolean().default(false),
  smtpUser: z.string().optional(),
  smtpPassword: z.string().optional(),
  emailFrom: z.string().optional(),
  smsProvider: z.enum(['twilio', 'none']).default('none'),

  stripeSecretKey: z.string().optional(),
  stripeWebhookSecret: z.string().optional(),

  clientId: z.string().trim().min(1).optional(),
  clientSecret: z.string().trim().min(1).optional(),
  baseUrl: z.string().url().optional(),
  timeout: z.number().int().positive().default(30000),
  supplierDeadlineMs: z.number().int().positive().default(30000),
  supplierMaxRetries: z.number().int().min(0).max(5).default(2),
  supplierMaxConcurrent: z.number().int().positive().default(5),
  supplierMaxQueue: z.number().int().min(0).default(50),
  supplierMaxRequestsPerSecond: z.number().positive().default(10),

  frontendUrl: z.string().url().optional(),
  xlmUsdRate: z.number().positive().default(0.12),

  cspReportOnly: z.boolean().default(true),

  qualityScanCron: z.string().default('0 2 * * *'),
  archivalJobCron: z.string().default('0 3 * * *'),
}).superRefine((config, context) => {
  if (config.clientId && !config.clientSecret) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['clientSecret'],
      message: 'is required when AMADEUS_CLIENT_ID is configured',
    });
  }
  if (config.clientSecret && !config.clientId) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['clientId'],
      message: 'is required when AMADEUS_CLIENT_SECRET is configured',
    });
  }
  if (config.baseUrl) {
    try {
      if (new URL(config.baseUrl).protocol !== 'https:') {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baseUrl'],
          message: 'must use HTTPS',
        });
      }
    } catch {
      // The URL schema reports malformed values without echoing them.
    }
  }
});

export type Config = z.infer<typeof configSchema>;

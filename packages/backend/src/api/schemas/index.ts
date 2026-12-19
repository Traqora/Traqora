// @ts-ignore
import { z } from 'zod';

// Authentication schemas
const walletAddressSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^G[A-Z2-7]{55}$/, 'Must be a valid Stellar public key');

export const challengeSchema = z.object({
  walletAddress: walletAddressSchema,
});

export const verifySchema = z.object({
  walletAddress: walletAddressSchema,
  signature: z.string().trim().min(1, 'Signature is required'),
  walletType: z.enum(['freighter', 'albedo', 'rabet']),
});

export const refreshSchema = z.object({
  refreshToken: z.string().trim().min(1, 'Refresh token is required'),
});

export const verifyTwoFactorSchema = z.object({
  walletAddress: walletAddressSchema,
  token: z.string().trim().min(1, 'Token is required'),
  isBackupCode: z.boolean().optional(),
});

export const verifyTwoFactorSchema = z.object({
  walletAddress: z.string().min(56).max(56).startsWith('G'),
  token: z.string().trim().min(1),
  isBackupCode: z.boolean().optional(),
});

export const accountRecoverySchema = z.object({
  walletAddress: z.string().min(56).max(56).startsWith('G'),
  recoveryCode: z.string().trim().min(1),
});

export const V1_BOOKING_CONTRACT_VERSION = 'v1' as const;

const iataNameRegex = /^[A-Za-z\s'\-]+$/;
const iataNameField = (label: string) =>
  z
    .string()
    .min(1, `${label} is required`)
    .max(100, `${label} must be 100 characters or fewer`)
    .trim()
    .regex(iataNameRegex, `${label} may only contain letters, spaces, hyphens, and apostrophes`);

// Booking schemas (v1)
export const passengerSchema = z.object({
  email: z.string().email(),
  firstName: iataNameField('First name'),
  lastName: iataNameField('Last name'),
  middleName: z.string().optional(),
  title: z.string().optional(),
  suffix: z.string().optional(),
  dateOfBirth: z.string().optional(),
  nationality: z.string().optional(),
  phone: z.string().min(4).optional(),
  sorobanAddress: z.string().min(1),
});

export const createBookingSchema = z.object({
  flightId: z.string().uuid(),
  passenger: passengerSchema,
  offerRef: z.string().uuid().optional(),
  repriceAccepted: z.boolean().optional(),
});

export const bookingIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const cancelBookingSchema = z.object({}).optional();

export const upgradeBookingSchema = z.object({
  targetClass: z.enum(['economy', 'premium_economy', 'business', 'first']),
});

// Refund schemas
export const createRefundSchema = z.object({
  bookingId: z.string().uuid(),
  reason: z.enum([
    'flight_cancelled',
    'flight_delayed',
    'customer_request',
    'duplicate_booking',
    'service_issue',
    'other',
  ]),
  reasonDetails: z.string().optional(),
  requestedBy: z.string().optional(),
});

export const manualReviewSchema = z.object({
  approved: z.boolean(),
  reviewedBy: z.string().min(1),
  reviewNotes: z.string().min(1),
  customRefundPercentage: z.number().min(0).max(100).optional(),
});

export const submitOnchainSchema = z.object({
  signedXdr: z.string().min(1),
});

export const V1_BOOKING_API_CONTRACT = {
  version: V1_BOOKING_CONTRACT_VERSION,
  basePath: '/api/v1/bookings',
  endpoints: {
    create: {
      method: 'POST',
      path: '/api/v1/bookings',
      auth: 'bearerAuth',
      headers: ['Idempotency-Key'],
      requestSchema: createBookingSchema,
    },
    read: {
      method: 'GET',
      path: '/api/v1/bookings/:id',
      auth: 'bearerAuth',
      paramsSchema: bookingIdParamSchema,
    },
    transactionStatus: {
      method: 'GET',
      path: '/api/v1/bookings/:id/transaction-status',
      auth: 'bearerAuth',
      paramsSchema: bookingIdParamSchema,
    },
    submitOnchain: {
      method: 'POST',
      path: '/api/v1/bookings/:id/submit-onchain',
      auth: 'bearerAuth',
      paramsSchema: bookingIdParamSchema,
      requestSchema: submitOnchainSchema,
    },
    cancel: {
      method: 'POST',
      path: '/api/v1/bookings/:id/cancel',
      auth: 'bearerAuth',
      paramsSchema: bookingIdParamSchema,
      requestSchema: cancelBookingSchema,
    },
    upgrade: {
      method: 'POST',
      path: '/api/v1/bookings/:id/upgrade',
      auth: 'bearerAuth',
      paramsSchema: bookingIdParamSchema,
      requestSchema: upgradeBookingSchema,
    },
    stripeWebhook: {
      method: 'POST',
      path: '/api/v1/bookings/webhook/stripe',
      auth: 'stripeSignature',
    },
  },
} as const;



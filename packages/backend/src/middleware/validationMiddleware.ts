// @ts-ignore
import { Request, Response, NextFunction } from 'express';
// @ts-ignore
import { z } from 'zod';
import { challengeSchema, verifySchema, refreshSchema, verifyTwoFactorSchema, accountRecoverySchema, createBookingSchema, createRefundSchema } from '../api/schemas';
import { flightSearchQuerySchema } from '../api/schemas/flightSearch';

// Map paths to their corresponding zod body schemas
const schemaMap: Record<string, z.ZodTypeAny> = {
  '/api/v1/auth/challenge': challengeSchema,
  '/api/v1/auth/verify': verifySchema,
  '/api/v1/auth/refresh': refreshSchema,
  '/api/v1/auth/verify-2fa': verifyTwoFactorSchema,
  '/api/v1/auth/recover': accountRecoverySchema,
  '/api/v1/bookings': createBookingSchema,
  '/api/v1/refunds/request': createRefundSchema,
};

// Map GET paths to their corresponding zod query schemas (#1381)
const querySchemaMap: Record<string, z.ZodTypeAny> = {
  '/api/v1/flights/search': flightSearchQuerySchema,
};

function sendValidationError(res: Response, error: z.ZodError) {
  return res.status(400).json({
    success: false,
    error: {
      message: 'Validation error',
      code: 'VALIDATION_ERROR',
      details: error.issues,
      retryable: false,
      requestId: String(res.locals?.requestId || 'unknown'),
      timestamp: new Date().toISOString(),
    },
  });
}

export interface ValidateRequestOptions {
  /** Override or supply a query schema for GET endpoints. */
  querySchema?: z.ZodTypeAny;
}

/**
 * Shared request validation middleware for JSON bodies and GET query parameters.
 */
export const validateRequest = (path: string, options: ValidateRequestOptions = {}) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const bodySchema = schemaMap[path];
    const querySchema = options.querySchema ?? querySchemaMap[path];

    if (!bodySchema && !querySchema) {
      return next();
    }

    try {
      if (bodySchema) {
        req.body = bodySchema.parse(req.body ?? {});
      }

      if (req.method === 'GET' && querySchema) {
        req.query = querySchema.parse(req.query ?? {}) as Request['query'];
      }

      next();
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return sendValidationError(res, error);
      }

      next(error);
    }
  };
};

/**
 * Standalone query parameter validation middleware for route handlers (#1381).
 */
export const validateQuery = (schema: z.ZodTypeAny) => {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      req.query = schema.parse(req.query ?? {}) as Request['query'];
      next();
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return sendValidationError(res, error);
      }
      next(error);
    }
  };
};

// Helper function to get body schema for a specific path
export const getSchemaForPath = (path: string): z.ZodTypeAny | undefined => {
  return schemaMap[path];
};

// Helper function to get query schema for a specific path
export const getQuerySchemaForPath = (path: string): z.ZodTypeAny | undefined => {
  return querySchemaMap[path];
};

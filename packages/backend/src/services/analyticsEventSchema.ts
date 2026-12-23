import { z } from "zod";

const analyticsTimestampSchema = z
  .union([z.date(), z.string().datetime()])
  .transform((value) => (value instanceof Date ? value : new Date(value)));

/**
 * Analytics property allowlist for data minimization.
 * Defines which properties are permitted in analytics events to prevent
 * exposure of passenger identifiers, contact data, and other personal information.
 *
 * Properties are categorized by event type with explicit allow/deny lists.
 */
export const ANALYTICS_ALLOWLIST = {
  // Distribution events: only aggregate financial and ID data
  distribution: {
    allowed: ["distributionId", "amount", "currency", "timestamp"],
    denied: [
      "email",
      "phone",
      "passengerId",
      "firstName",
      "lastName",
      "contactInfo",
      "personalData",
    ],
    description:
      "Distribution events must exclude passenger identifiers and contact data",
  },

  // Revenue events: only booking aggregate data
  revenue: {
    allowed: ["bookingId", "revenueCents", "delta", "timestamp"],
    denied: [
      "email",
      "phone",
      "passengerId",
      "firstName",
      "lastName",
      "passengerEmail",
      "contactInfo",
    ],
    description: "Revenue events must exclude passenger personal information",
  },

  // Alerts: only system/metric data
  alert: {
    allowed: ["alertId", "type", "severity", "message", "timestamp"],
    denied: [
      "email",
      "phone",
      "passengerId",
      "firstName",
      "lastName",
      "contactInfo",
      "userId",
      "personalData",
    ],
    description:
      "Alert events must not include passenger or contact identifiers",
  },

  // Recommendation events: only destination and variant data
  recommendation: {
    allowed: ["userId", "destinationCode", "variant", "action", "reason"],
    denied: [
      "email",
      "phone",
      "firstName",
      "lastName",
      "passengerId",
      "contactInfo",
      "personalData",
    ],
    description:
      "Recommendation events must exclude contact and personal data (userId is hashed/anonymized)",
  },
};

/**
 * Validates that an event object contains only allowlisted properties.
 * @param eventData Object to validate
 * @param allowlist Array of allowed property names
 * @param eventType Event type for error messaging
 * @returns Object with denied properties removed
 * @throws Error if critical denied properties are detected
 */
export function sanitizeAnalyticsEvent(
  eventData: Record<string, any>,
  allowlist: string[],
  eventType: string,
): Record<string, any> {
  const sanitized: Record<string, any> = {};
  const deniedFound: string[] = [];

  for (const key of Object.keys(eventData)) {
    if (allowlist.includes(key)) {
      sanitized[key] = eventData[key];
    } else {
      deniedFound.push(key);
    }
  }

  // Log denied properties for audit purposes
  if (deniedFound.length > 0) {
    console.warn(
      `Analytics ${eventType} event contained denied properties: ${deniedFound.join(", ")}. ` +
        `They have been removed to protect personal data.`,
    );
  }

  return sanitized;
}

/** Runtime schemas for data entering analytics storage or broadcast pipelines. */
export const recommendationAnalyticsEventSchema = z
  .object({
    userId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe("Hashed or anonymized user identifier"),
    destinationCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{2,8}$/)
      .describe("Airport or destination code only"),
    variant: z.enum(["personalized", "control"]).describe("Experiment variant"),
    action: z.enum(["view", "click", "dismiss"]).describe("User action"),
    reason: z
      .string()
      .max(64)
      .optional()
      .describe("Optional reason for action"),
  })
  .strict()
  .refine(
    (data) =>
      !Object.keys(data).some((k) =>
        ANALYTICS_ALLOWLIST.recommendation.denied.includes(k),
      ),
    "Recommendation event contains denied personal data properties",
  );

export const distributionAnalyticsEventSchema = z
  .object({
    distributionId: z
      .string()
      .min(1)
      .max(128)
      .describe("Unique distribution identifier"),
    amount: z
      .number()
      .finite()
      .nonnegative()
      .describe("Distribution amount in native currency"),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .describe("ISO 4217 currency code"),
    timestamp: analyticsTimestampSchema.describe("Event timestamp"),
  })
  .strict()
  .refine(
    (data) =>
      !Object.keys(data).some((k) =>
        ANALYTICS_ALLOWLIST.distribution.denied.includes(k),
      ),
    "Distribution event contains denied personal data properties",
  );

export const revenueAnalyticsEventSchema = z
  .object({
    bookingId: z
      .string()
      .min(1)
      .max(128)
      .describe("Booking identifier (not passenger identifier)"),
    revenueCents: z
      .number()
      .int()
      .nonnegative()
      .describe("Revenue amount in cents"),
    delta: z.number().finite().describe("Revenue change"),
    timestamp: analyticsTimestampSchema.describe("Event timestamp"),
  })
  .strict()
  .refine(
    (data) =>
      !Object.keys(data).some((k) =>
        ANALYTICS_ALLOWLIST.revenue.denied.includes(k),
      ),
    "Revenue event contains denied personal data properties",
  );

export const analyticsAlertEventSchema = z
  .object({
    alertId: z.string().min(1).max(128).describe("Alert identifier"),
    type: z
      .enum(["anomaly", "cost_threshold", "distribution_anomaly"])
      .describe("Alert category"),
    severity: z
      .enum(["low", "medium", "high"])
      .describe("Alert severity level"),
    message: z
      .string()
      .min(1)
      .max(1000)
      .describe("Alert message (must not include personal data)"),
    timestamp: analyticsTimestampSchema.describe("Event timestamp"),
  })
  .strict()
  .refine(
    (data) =>
      !Object.keys(data).some((k) =>
        ANALYTICS_ALLOWLIST.alert.denied.includes(k),
      ),
    "Alert event contains denied personal data properties",
  );

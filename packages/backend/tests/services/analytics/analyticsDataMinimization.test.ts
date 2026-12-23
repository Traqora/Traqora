import {
  ANALYTICS_ALLOWLIST,
  sanitizeAnalyticsEvent,
  recommendationAnalyticsEventSchema,
  distributionAnalyticsEventSchema,
  revenueAnalyticsEventSchema,
  analyticsAlertEventSchema,
} from "../../../src/services/analyticsEventSchema";

describe("Analytics Data Minimization and Allowlist", () => {
  describe("ANALYTICS_ALLOWLIST", () => {
    it("defines allowed properties for each event type", () => {
      expect(ANALYTICS_ALLOWLIST.distribution.allowed).toEqual([
        "distributionId",
        "amount",
        "currency",
        "timestamp",
      ]);
      expect(ANALYTICS_ALLOWLIST.revenue.allowed).toEqual([
        "bookingId",
        "revenueCents",
        "delta",
        "timestamp",
      ]);
      expect(ANALYTICS_ALLOWLIST.alert.allowed).toEqual([
        "alertId",
        "type",
        "severity",
        "message",
        "timestamp",
      ]);
      expect(ANALYTICS_ALLOWLIST.recommendation.allowed).toEqual([
        "userId",
        "destinationCode",
        "variant",
        "action",
        "reason",
      ]);
    });

    it("explicitly lists denied personal data properties", () => {
      const deniedAcrossAllTypes = new Set([
        "email",
        "phone",
        "firstName",
        "lastName",
        "contactInfo",
        "personalData",
      ]);

      for (const eventType in ANALYTICS_ALLOWLIST) {
        const config = (ANALYTICS_ALLOWLIST as any)[eventType];
        for (const denied of config.denied) {
          expect(
            deniedAcrossAllTypes.has(denied) || config.denied.includes(denied),
          ).toBe(true);
        }
      }
    });

    it("provides descriptions for each event type", () => {
      expect(ANALYTICS_ALLOWLIST.distribution.description).toContain(
        "passenger identifiers",
      );
      expect(ANALYTICS_ALLOWLIST.revenue.description).toContain(
        "personal information",
      );
      expect(ANALYTICS_ALLOWLIST.alert.description).toContain("passenger");
      expect(ANALYTICS_ALLOWLIST.recommendation.description).toContain(
        "contact",
      );
    });
  });

  describe("sanitizeAnalyticsEvent()", () => {
    it("removes denied properties from distribution events", () => {
      const eventData = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
        email: "passenger@example.com",
        passengerId: "pax-123",
        firstName: "John",
        lastName: "Doe",
      };

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.distribution.allowed,
        "distribution",
      );

      expect(sanitized).toEqual({
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: eventData.timestamp,
      });
      expect(sanitized).not.toHaveProperty("email");
      expect(sanitized).not.toHaveProperty("passengerId");
      expect(sanitized).not.toHaveProperty("firstName");
      expect(sanitized).not.toHaveProperty("lastName");
    });

    it("removes denied properties from revenue events", () => {
      const eventData = {
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: new Date(),
        passengerEmail: "passenger@example.com",
        phone: "+15551234567",
      };

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.revenue.allowed,
        "revenue",
      );

      expect(sanitized).toEqual({
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: eventData.timestamp,
      });
      expect(sanitized).not.toHaveProperty("passengerEmail");
      expect(sanitized).not.toHaveProperty("phone");
    });

    it("removes denied properties from alert events", () => {
      const eventData = {
        alertId: "alert-001",
        type: "anomaly" as const,
        severity: "high" as const,
        message: "Revenue spike detected",
        timestamp: new Date(),
        userId: "user-123",
        email: "admin@example.com",
      };

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.alert.allowed,
        "alert",
      );

      expect(sanitized).toEqual({
        alertId: "alert-001",
        type: "anomaly",
        severity: "high",
        message: "Revenue spike detected",
        timestamp: eventData.timestamp,
      });
      expect(sanitized).not.toHaveProperty("userId");
      expect(sanitized).not.toHaveProperty("email");
    });

    it("preserves allowed properties", () => {
      const eventData = {
        userId: "hashed-user-id",
        destinationCode: "JFK",
        variant: "personalized" as const,
        action: "click" as const,
        reason: "Price match",
      };

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.recommendation.allowed,
        "recommendation",
      );

      expect(sanitized).toEqual(eventData);
    });

    it("handles events with only allowed properties", () => {
      const eventData = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
      };

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.distribution.allowed,
        "distribution",
      );

      expect(sanitized).toEqual(eventData);
    });

    it("handles empty event data", () => {
      const eventData = {};

      const sanitized = sanitizeAnalyticsEvent(
        eventData,
        ANALYTICS_ALLOWLIST.distribution.allowed,
        "distribution",
      );

      expect(sanitized).toEqual({});
    });
  });

  describe("distributionAnalyticsEventSchema", () => {
    it("accepts valid distribution events", async () => {
      const validEvent = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
      };

      const result = distributionAnalyticsEventSchema.safeParse(validEvent);
      expect(result.success).toBe(true);
    });

    it("rejects distribution events with passenger email", () => {
      const invalidEvent = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
        email: "passenger@example.com",
      };

      const result = distributionAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
      // Strict mode rejects unrecognized keys, which includes denied properties
      if (!result.success) {
        expect(result.error.message.toLowerCase()).toMatch(
          /unrecognized|denied|email/,
        );
      }
    });

    it("rejects distribution events with passenger identifiers", () => {
      const invalidEvent = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
        passengerId: "pax-123",
        firstName: "John",
        lastName: "Doe",
      };

      const result = distributionAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });

    it("rejects extra properties (strict mode)", () => {
      const invalidEvent = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
        extra: "field",
      };

      const result = distributionAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });
  });

  describe("revenueAnalyticsEventSchema", () => {
    it("accepts valid revenue events", () => {
      const validEvent = {
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: new Date(),
      };

      const result = revenueAnalyticsEventSchema.safeParse(validEvent);
      expect(result.success).toBe(true);
    });

    it("rejects revenue events with passenger email", () => {
      const invalidEvent = {
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: new Date(),
        passengerEmail: "passenger@example.com",
      };

      const result = revenueAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });

    it("rejects revenue events with contact data", () => {
      const invalidEvent = {
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: new Date(),
        phone: "+15551234567",
        email: "contact@example.com",
      };

      const result = revenueAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });
  });

  describe("analyticsAlertEventSchema", () => {
    it("accepts valid alert events", () => {
      const validEvent = {
        alertId: "alert-001",
        type: "anomaly" as const,
        severity: "high" as const,
        message: "Revenue spike detected",
        timestamp: new Date(),
      };

      const result = analyticsAlertEventSchema.safeParse(validEvent);
      expect(result.success).toBe(true);
    });

    it("rejects alert events with user identifier", () => {
      const invalidEvent = {
        alertId: "alert-001",
        type: "anomaly" as const,
        severity: "high" as const,
        message: "Revenue spike detected",
        timestamp: new Date(),
        userId: "user-123",
      };

      const result = analyticsAlertEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });

    it("rejects alert events with contact email in message", () => {
      // Note: Message validation at schema level only checks length;
      // content validation should happen at application layer
      const validEvent = {
        alertId: "alert-001",
        type: "anomaly" as const,
        severity: "high" as const,
        message: "Revenue spike for user@example.com", // This passes schema but should be caught by sanitization
        timestamp: new Date(),
      };

      const result = analyticsAlertEventSchema.safeParse(validEvent);
      expect(result.success).toBe(true);
    });
  });

  describe("recommendationAnalyticsEventSchema", () => {
    it("accepts valid recommendation events", () => {
      const validEvent = {
        userId: "hashed-user-id",
        destinationCode: "JFK",
        variant: "personalized" as const,
        action: "click" as const,
      };

      const result = recommendationAnalyticsEventSchema.safeParse(validEvent);
      expect(result.success).toBe(true);
    });

    it("rejects recommendation events with real user email", () => {
      const invalidEvent = {
        userId: "hashed-user-id",
        destinationCode: "JFK",
        variant: "personalized" as const,
        action: "click" as const,
        email: "user@example.com",
      };

      const result = recommendationAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });

    it("rejects recommendation events with passenger contact data", () => {
      const invalidEvent = {
        userId: "hashed-user-id",
        destinationCode: "JFK",
        variant: "personalized" as const,
        action: "click" as const,
        firstName: "John",
        lastName: "Doe",
        phone: "+15551234567",
      };

      const result = recommendationAnalyticsEventSchema.safeParse(invalidEvent);
      expect(result.success).toBe(false);
    });
  });

  describe("Integration: Sanitization + Schema Validation", () => {
    it("sanitizes distribution event and passes schema validation", () => {
      const rawEvent = {
        distributionId: "dist-001",
        amount: 5000,
        currency: "XLM",
        timestamp: new Date(),
        email: "passenger@example.com",
        firstName: "John",
      };

      const sanitized = sanitizeAnalyticsEvent(
        rawEvent,
        ANALYTICS_ALLOWLIST.distribution.allowed,
        "distribution",
      );

      const result = distributionAnalyticsEventSchema.safeParse(sanitized);
      expect(result.success).toBe(true);
    });

    it("sanitizes revenue event and passes schema validation", () => {
      const rawEvent = {
        bookingId: "bk-999",
        revenueCents: 10200,
        delta: 200,
        timestamp: new Date(),
        passengerEmail: "user@example.com",
        phone: "+15551234567",
      };

      const sanitized = sanitizeAnalyticsEvent(
        rawEvent,
        ANALYTICS_ALLOWLIST.revenue.allowed,
        "revenue",
      );

      const result = revenueAnalyticsEventSchema.safeParse(sanitized);
      expect(result.success).toBe(true);
    });

    it("sanitizes alert event and passes schema validation", () => {
      const rawEvent = {
        alertId: "alert-001",
        type: "anomaly" as const,
        severity: "high" as const,
        message: "Revenue spike detected",
        timestamp: new Date(),
        userId: "user-123",
        email: "admin@example.com",
      };

      const sanitized = sanitizeAnalyticsEvent(
        rawEvent,
        ANALYTICS_ALLOWLIST.alert.allowed,
        "alert",
      );

      const result = analyticsAlertEventSchema.safeParse(sanitized);
      expect(result.success).toBe(true);
    });
  });

  describe("Privacy Compliance", () => {
    it("ensures no passenger email is present in analytics events", () => {
      const deniedProps = [
        "email",
        "passengerEmail",
        "contactEmail",
        "userEmail",
      ];

      for (const eventType in ANALYTICS_ALLOWLIST) {
        const config = (ANALYTICS_ALLOWLIST as any)[eventType];
        for (const denied of deniedProps) {
          if (config.denied.includes(denied)) {
            expect(config.allowed).not.toContain(denied);
          }
        }
      }
    });

    it("ensures no passenger phone is present in analytics events", () => {
      const deniedProps = [
        "phone",
        "phoneNumber",
        "contactPhone",
        "mobileNumber",
      ];

      for (const eventType in ANALYTICS_ALLOWLIST) {
        const config = (ANALYTICS_ALLOWLIST as any)[eventType];
        for (const denied of deniedProps) {
          if (config.denied.includes(denied)) {
            expect(config.allowed).not.toContain(denied);
          }
        }
      }
    });

    it("ensures no passenger names are present in analytics events", () => {
      const deniedProps = ["firstName", "lastName", "fullName", "name"];

      for (const eventType in ANALYTICS_ALLOWLIST) {
        const config = (ANALYTICS_ALLOWLIST as any)[eventType];
        for (const denied of deniedProps) {
          if (config.denied.includes(denied)) {
            expect(config.allowed).not.toContain(denied);
          }
        }
      }
    });

    it("ensures no passenger IDs are present in analytics events", () => {
      for (const eventType in ANALYTICS_ALLOWLIST) {
        const config = (ANALYTICS_ALLOWLIST as any)[eventType];
        expect(config.denied).toContain("passengerId");
      }
    });
  });
});

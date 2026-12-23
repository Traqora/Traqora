# Analytics Data Minimization and Allowlist

## Overview

This document defines the **analytics allowlist** for data minimization, ensuring that passenger identifiers, contact data, and other personal information are excluded from analytics events.

## Purpose

Analytics events are used to track business metrics, system health, and user behavior patterns. However, to protect passenger privacy and comply with data protection regulations, we maintain a strict allowlist of properties that may be included in each type of analytics event.

**Key Principles:**
- **Minimal Data**: Only aggregate, non-personally-identifiable data is captured
- **Explicit Allowlist**: Properties must be explicitly allowed for each event type
- **Automatic Sanitization**: Denied properties are removed before event processing
- **Logged Violations**: Attempts to send denied properties are logged for audit purposes

## Event Types and Allowlists

### 1. Distribution Events

**Purpose**: Track revenue distributions to airlines and partners

**Allowed Properties:**
- `distributionId` — Unique distribution identifier
- `amount` — Distribution amount in native currency units
- `currency` — ISO 4217 currency code (e.g., "XLM", "USD")
- `timestamp` — Event timestamp

**Denied Properties:**
- `email`, `phone` — Passenger contact information
- `passengerId`, `firstName`, `lastName` — Passenger identifiers
- `contactInfo`, `personalData` — Any personal data
- Any other undeclared properties (strict mode enforcement)

**Rationale**: Distribution events represent aggregate financial transactions. No individual passenger data is relevant or necessary for revenue tracking.

---

### 2. Revenue Events

**Purpose**: Track booking revenue, refunds, and revenue changes

**Allowed Properties:**
- `bookingId` — Booking identifier (not tied to a specific passenger)
- `revenueCents` — Revenue amount in cents
- `delta` — Revenue change amount
- `timestamp` — Event timestamp

**Denied Properties:**
- `email`, `passengerEmail` — Passenger email addresses
- `phone`, `phoneNumber` — Passenger phone numbers
- `passengerId` — Passenger identifiers
- `firstName`, `lastName` — Passenger names
- `contactInfo` — Any contact information

**Rationale**: Revenue tracking is about financial metrics, not passenger identity. The booking ID is decoupled from passenger information.

---

### 3. Alert Events

**Purpose**: Track system anomalies, cost thresholds, and distribution anomalies

**Allowed Properties:**
- `alertId` — Alert identifier
- `type` — Alert category (e.g., "anomaly", "cost_threshold")
- `severity` — Alert severity level ("low", "medium", "high")
- `message` — Alert description (must not include personal data)
- `timestamp` — Event timestamp

**Denied Properties:**
- `userId`, `email` — User identifiers
- `passengerId`, `firstName`, `lastName` — Passenger information
- `contactInfo`, `personalData` — Personal data of any kind

**Rationale**: Alerts are operational notifications. While a message may reference affected systems or metrics, it must never include passenger contact information or identifiers.

---

### 4. Recommendation Events

**Purpose**: Track personalized recommendation rendering and user engagement

**Allowed Properties:**
- `userId` — Hashed or anonymized user identifier (not actual email or name)
- `destinationCode` — Airport or destination code (e.g., "JFK", "LAX")
- `variant` — Experiment variant ("personalized" or "control")
- `action` — User action ("view", "click", "dismiss")
- `reason` — Optional reason for the action (e.g., "Price match", "Better date")

**Denied Properties:**
- `email`, `phone` — Contact information
- `firstName`, `lastName` — Passenger names
- `passengerId` — Passenger identifier
- `contactInfo`, `personalData` — Personal data

**Rationale**: Recommendations are tracked at an aggregate level using anonymized or hashed identifiers. Destination codes are routing information, not personal data.

---

## Implementation

### Sanitization Function

The `sanitizeAnalyticsEvent()` function removes denied properties before event processing:

```typescript
import { sanitizeAnalyticsEvent, ANALYTICS_ALLOWLIST } from './analyticsEventSchema';

const rawEvent = {
  bookingId: 'bk-999',
  revenueCents: 10200,
  delta: 200,
  timestamp: new Date(),
  passengerEmail: 'user@example.com',  // ← WILL BE REMOVED
  phone: '+15551234567',                // ← WILL BE REMOVED
};

const sanitized = sanitizeAnalyticsEvent(
  rawEvent,
  ANALYTICS_ALLOWLIST.revenue.allowed,
  'revenue'
);
// Result: { bookingId, revenueCents, delta, timestamp }
```

### Zod Schema Validation

Each event type has a Zod schema with built-in validation:

```typescript
import { revenueAnalyticsEventSchema } from './analyticsEventSchema';

const event = {
  bookingId: 'bk-999',
  revenueCents: 10200,
  delta: 200,
  timestamp: new Date(),
  email: 'passenger@example.com',
};

const result = revenueAnalyticsEventSchema.safeParse(event);
if (!result.success) {
  console.error('Invalid event:', result.error.message);
  // Error: unrecognized key 'email'
}
```

---

## Usage in Application Code

When creating analytics events:

1. **Use only allowed properties** for the event type
2. **Sanitize if necessary** using `sanitizeAnalyticsEvent()`
3. **Validate using the schema** before broadcasting
4. **Log denied properties** for audit and debugging

Example:

```typescript
import {
  broadcastRevenueUpdate,
  ANALYTICS_ALLOWLIST,
  sanitizeAnalyticsEvent,
  revenueAnalyticsEventSchema,
} from './analyticsEventSchema';

function handleBookingRefund(booking: Booking, refundAmount: number) {
  const rawEvent = {
    bookingId: booking.id,
    revenueCents: -refundAmount,
    delta: -refundAmount,
    timestamp: new Date(),
    // ❌ Don't include passenger data:
    // passengerId: booking.passengerId,
    // passengerEmail: booking.passenger.email,
  };

  // Sanitize (removes any stray denied properties)
  const sanitized = sanitizeAnalyticsEvent(
    rawEvent,
    ANALYTICS_ALLOWLIST.revenue.allowed,
    'revenue'
  );

  // Validate
  const result = revenueAnalyticsEventSchema.safeParse(sanitized);
  if (result.success) {
    broadcastRevenueUpdate(io, result.data);
  } else {
    logger.error('Failed to broadcast revenue update:', result.error);
  }
}
```

---

## Compliance and Audit

### Privacy Requirements Met

✅ **No passenger email addresses** in analytics events  
✅ **No passenger phone numbers** in analytics events  
✅ **No passenger names or identifiers** in analytics events  
✅ **No unencrypted PII** in analytics events  
✅ **Explicit deny lists** prevent accidental inclusion  
✅ **Automated sanitization** catches violations before broadcast  
✅ **Logged violations** enable audit trails  

### Testing

Comprehensive test coverage includes:

- **Allowlist validation**: Ensures properties match expected lists
- **Sanitization tests**: Verifies denied properties are removed
- **Schema validation**: Confirms events reject denied properties
- **Integration tests**: Ensures sanitization + schema work together
- **Privacy compliance tests**: Validates no personal data leaks

Run tests with:

```bash
npm test -- analyticsDataMinimization.test.ts
```

---

## Maintenance and Updates

When adding new analytics event types:

1. **Define the event type** in `ANALYTICS_ALLOWLIST`
2. **Create an allowed list** with minimal required properties
3. **Create a denied list** including at least: `email`, `phone`, `passengerId`, `firstName`, `lastName`
4. **Create a Zod schema** with `.refine()` to check denied properties
5. **Add comprehensive tests** for sanitization and validation
6. **Document the rationale** for property choices

---

## References

- **Issue**: Minimize personal data in analytics events
- **Data Protection**: GDPR, CCPA, and industry best practices
- **Implementation**: `src/services/analyticsEventSchema.ts`
- **Tests**: `tests/services/analytics/analyticsDataMinimization.test.ts`

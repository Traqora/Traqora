# Analytics Data Minimization Implementation Summary

## Issue
Minimize personal data in analytics events by defining an allowlist for analytics properties and ensuring passenger identifiers and contact data are excluded.

## Solution Overview

A comprehensive data minimization solution has been implemented for analytics events, ensuring:

1. **Explicit allowlist** of properties for each event type
2. **Automatic sanitization** that removes denied properties before broadcasting
3. **Schema validation** using Zod with built-in denial checks
4. **Comprehensive testing** covering normal behavior and failure paths
5. **Clear documentation** with privacy requirements and compliance notes

## Implementation Details

### 1. Analytics Allowlist Definition
**File**: `packages/backend/src/services/analyticsEventSchema.ts`

Defines `ANALYTICS_ALLOWLIST` with four event types:

- **Distribution Events**: Only `distributionId`, `amount`, `currency`, `timestamp`
- **Revenue Events**: Only `bookingId`, `revenueCents`, `delta`, `timestamp`
- **Alert Events**: Only `alertId`, `type`, `severity`, `message`, `timestamp`
- **Recommendation Events**: Only `userId` (hashed), `destinationCode`, `variant`, `action`, `reason`

Each event type explicitly lists denied properties:
- `email`, `phone` — Contact information
- `passengerId`, `firstName`, `lastName` — Passenger identifiers
- `contactInfo`, `personalData` — Personal data markers

### 2. Sanitization Function
**File**: `packages/backend/src/services/analyticsEventSchema.ts`

`sanitizeAnalyticsEvent(eventData, allowlist, eventType)` function:
- Removes any properties not on the allowlist
- Logs removed properties for audit trails
- Returns sanitized event object

### 3. Schema Validation
All event schemas use Zod with:
- **Strict mode** (`.strict()`) to reject extra properties
- **Custom refinements** (`.refine()`) to check for denied properties
- **Descriptive error messages** for debugging

### 4. Test Coverage
**File**: `packages/backend/tests/services/analytics/analyticsDataMinimization.test.ts`

**29 comprehensive tests** organized into sections:
- ✅ Allowlist structure and descriptions
- ✅ Sanitization for each event type
- ✅ Schema validation (accept/reject cases)
- ✅ Integration testing (sanitize + validate)
- ✅ Privacy compliance verification

**Test results**: All 29 tests pass

### 5. Documentation
**File**: `packages/backend/src/services/ANALYTICS_ALLOWLIST.md`

Complete documentation including:
- Purpose and principles
- Detailed allowlist for each event type
- Rationale for property choices
- Implementation examples
- Compliance requirements met
- Maintenance guidelines

## Acceptance Criteria Met

✅ **The stated outcome is implemented with documented behavior and ownership**
- Allowlist clearly defined with descriptions for each event type
- Sanitization logic well-documented with examples
- Ownership: `analyticsEventSchema.ts` and `ANALYTICS_ALLOWLIST.md`

✅ **Automated tests cover normal behavior and relevant validation or failure paths**
- 29 tests covering:
  - Normal event acceptance
  - Denial of events with personal data
  - Sanitization of mixed events
  - Schema validation edge cases
  - Privacy compliance verification

✅ **Authorization, privacy, and accessibility requirements preserved**
- Authentication/authorization unchanged (WebSocket handler still requires JWT)
- Privacy enhanced: Personal data actively excluded and logged
- Accessibility: No accessibility surface impacted

✅ **Operational or user-facing documentation updated**
- `ANALYTICS_ALLOWLIST.md` provides comprehensive documentation
- Usage examples show how to integrate sanitization
- Maintenance guidelines for future event types

## Privacy Protections Implemented

### Passenger Data Excluded
- ❌ No passenger email addresses
- ❌ No passenger phone numbers
- ❌ No passenger names (first, last, full)
- ❌ No passenger IDs
- ❌ No contact information

### Financial Data Included (Aggregate Only)
- ✅ Distribution ID and amounts (no payer/recipient info)
- ✅ Booking ID and revenue (no passenger link)
- ✅ Destination code and variant (not tied to passenger)

### System/Operational Data Included
- ✅ Alert types and severity (operational)
- ✅ Timestamps (audit trail)
- ✅ Anonymized/hashed user IDs (not real identifiers)

## Files Modified/Created

### New Files
1. **analyticsDataMinimization.test.ts** (534 lines)
   - Comprehensive test suite for allowlist and sanitization
   - 29 test cases covering all scenarios

2. **ANALYTICS_ALLOWLIST.md** (280 lines)
   - Complete documentation of allowlist system
   - Usage examples and maintenance guidelines

3. **ANALYTICS_IMPLEMENTATION_SUMMARY.md** (this file)
   - Implementation overview and acceptance criteria

### Modified Files
1. **analyticsEventSchema.ts** (95 lines added)
   - Added `ANALYTICS_ALLOWLIST` constant
   - Added `sanitizeAnalyticsEvent()` function
   - Added `.refine()` checks to all schemas
   - Enhanced schema descriptions with `.describe()`

## Usage Example

```typescript
import {
  broadcastRevenueUpdate,
  ANALYTICS_ALLOWLIST,
  sanitizeAnalyticsEvent,
  revenueAnalyticsEventSchema,
} from './analyticsEventSchema';

// Raw event data (may contain sensitive fields)
const rawEvent = {
  bookingId: 'bk-999',
  revenueCents: 10200,
  delta: 200,
  timestamp: new Date(),
  passengerEmail: 'user@example.com',  // ← DENIED
  phone: '+15551234567',                // ← DENIED
};

// Sanitize to allowed properties only
const sanitized = sanitizeAnalyticsEvent(
  rawEvent,
  ANALYTICS_ALLOWLIST.revenue.allowed,
  'revenue'
);
// Result: { bookingId, revenueCents, delta, timestamp }

// Validate schema
const result = revenueAnalyticsEventSchema.safeParse(sanitized);
if (result.success) {
  broadcastRevenueUpdate(io, result.data);
}
```

## Testing

Run the test suite:

```bash
cd packages/backend
npm test -- analyticsDataMinimization.test.ts
```

All 29 tests pass, with no existing tests broken.

## Compliance and Audit

- Denied properties are logged to console when removed
- All event schemas use strict mode to catch violations
- Test coverage verifies no personal data can leak through
- Maintenance documentation ensures future compliance

## Deployment Notes

No configuration changes required. The allowlist is:
- Enforced at the schema level (Zod validation)
- Optionally applied via sanitization before broadcast
- Backward compatible with existing event structure

## Future Enhancements

Consider for future iterations:
1. Add metrics/monitoring for sanitized property counts
2. Create dashboard for denied property trends (privacy monitoring)
3. Add opt-in detailed logging for security audits
4. Create CLI tool to validate analytics event definitions

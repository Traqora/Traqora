# Pre-Release Analytics Metric Change Audit

**Owner:** Analytics Platform Team  
**Implementation:** `packages/backend/src/services/analyticsMetricChangeAudit.ts`

## Release Gate Rules

Any release modifying `formula`, `aggregation`, `unit`, or `filterExpression` of a production analytics metric must pass `auditMetricDefinitionChange`:

1. **Owner Approval:** Signed off by the metric's documented `owner` with a valid ISO-8601 `approvedAt` timestamp and tracking `ticketId`.
2. **Comparison Report:** Includes `baselineValue`, `candidateValue`, `sampleSize > 0`, and `generatedAt`, verifying variance remains within `maxAllowedDeltaPercent`.

Unchanged definitions pass automatically; non-compliant changes return `allowed: false` with actionable blocking reasons.

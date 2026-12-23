import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditMetricDefinitionChange,
  type MetricDefinition,
} from '../../src/services/analyticsMetricChangeAudit.ts';

const baseline: MetricDefinition = {
  name: 'booking_conversion_rate',
  owner: 'analytics-lead',
  formula: 'confirmed_bookings / initiated_checkouts',
  aggregation: 'ratio',
  unit: 'percent',
  filterExpression: 'is_test = false',
};

test('allows release when metric definition is unchanged', () => {
  const result = auditMetricDefinitionChange({ baseline, candidate: { ...baseline } });
  assert.equal(result.allowed, true);
  assert.deepEqual(result.diffFields, []);
});

test('allows metric definition change with owner approval and valid comparison report', () => {
  const result = auditMetricDefinitionChange({
    baseline,
    candidate: { ...baseline, formula: 'confirmed_bookings / unique_checkout_sessions' },
    approval: {
      approvedBy: 'analytics-lead',
      approvedAt: '2026-04-01T10:00:00.000Z',
      ticketId: 'ANL-412',
    },
    comparisonReport: {
      baselineValue: 12.5,
      candidateValue: 13.0,
      sampleSize: 5000,
      generatedAt: '2026-04-01T09:30:00.000Z',
      maxAllowedDeltaPercent: 10,
    },
  });

  assert.equal(result.allowed, true);
  assert.deepEqual(result.diffFields, ['formula']);
  assert.equal(result.comparisonSummary?.deltaPercent, 4);
  assert.equal(result.comparisonSummary?.exceedsThreshold, false);
});

test('blocks metric definition changes missing owner approval or comparison report', () => {
  const result = auditMetricDefinitionChange({
    baseline,
    candidate: { ...baseline, unit: 'ratio' },
    approval: {
      approvedBy: 'unauthorized-user',
      approvedAt: '2026-04-01T10:00:00.000Z',
      ticketId: '',
    },
  });

  assert.equal(result.allowed, false);
  assert.equal(result.reasons.length, 3);
});

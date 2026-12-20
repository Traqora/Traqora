const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CohortAnalysisService,
  COHORT_QUERY_VERSION,
  COHORT_SEMANTICS,
} = require('../../src/analytics/cohort');

test('cohort retention report includes query version, semantics, and deterministic data cutoff', () => {
  const service = new CohortAnalysisService();
  const cutoff = '2024-03-01T00:00:00.000Z';

  const first = service.getReport({ period: 'month', dataCutoff: cutoff });
  const second = service.getReport({ period: 'month', dataCutoff: cutoff });

  assert.equal(first.queryVersion, COHORT_QUERY_VERSION);
  assert.equal(first.dataCutoff, cutoff);
  assert.deepEqual(first.semantics, COHORT_SEMANTICS);
  assert.deepEqual(first.cohorts, second.cohorts);
  assert.deepEqual(first.summary, second.summary);
  assert.deepEqual(
    first.cohorts.map((c) => c.cohort),
    ['2024-01', '2024-02'],
  );
  assert.equal(first.exportRows[0].queryVersion, COHORT_QUERY_VERSION);
  assert.equal(first.exportRows[0].dataCutoff, cutoff);
});

test('cohort retention handles empty cutoff windows and rejects invalid cutoff dates', () => {
  const service = new CohortAnalysisService();
  const emptyReport = service.getReport({ dataCutoff: '2023-01-01T00:00:00.000Z' });

  assert.equal(emptyReport.summary.totalCohorts, 0);
  assert.equal(emptyReport.summary.averageLtv, 0);
  assert.equal(emptyReport.summary.averageChurnRate, 0);

  assert.throws(
    () => service.getReport({ dataCutoff: 'not-a-valid-date' }),
    /Invalid dataCutoff timestamp/,
  );
});

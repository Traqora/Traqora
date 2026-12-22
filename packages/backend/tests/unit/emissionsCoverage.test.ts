import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEmissionsCoverage } from '../../src/services/emissionsCoverage.ts';

test('reports full route coordinate coverage with bounded uncertainty range', () => {
  const result = evaluateEmissionsCoverage(500, [
    { fromAirport: 'JFK', toAirport: 'LHR', hasExactCoordinates: true },
  ]);

  assert.equal(result.isEstimate, true);
  assert.equal(result.confidenceLevel, 'high');
  assert.equal(result.sourceCoverage, 'exact_route_coordinates');
  assert.equal(result.coveragePercent, 100);
  assert.deepEqual(result.missingSegments, []);
  assert.deepEqual(result.estimateRangeKg, { min: 450, max: 550 });
});

test('flags partial and fallback segment coverage instead of presenting exact figures', () => {
  const partial = evaluateEmissionsCoverage(600, [
    { fromAirport: 'JFK', toAirport: 'LHR', hasExactCoordinates: true },
    { fromAirport: 'LHR', toAirport: 'ZZZ', hasExactCoordinates: false },
  ]);
  assert.equal(partial.confidenceLevel, 'medium');
  assert.equal(partial.sourceCoverage, 'partial_segments');
  assert.equal(partial.coveragePercent, 50);
  assert.deepEqual(partial.missingSegments, [{ fromAirport: 'LHR', toAirport: 'ZZZ' }]);

  const fallback = evaluateEmissionsCoverage(115, [
    { fromAirport: 'AAA', toAirport: 'BBB', hasExactCoordinates: false },
  ]);
  assert.equal(fallback.confidenceLevel, 'low');
  assert.equal(fallback.sourceCoverage, 'fallback_distance_estimate');
  assert.equal(fallback.coveragePercent, 0);
  assert.equal(fallback.uncertaintyMarginPercent, 40);
});

test('validates segments and non-negative CO2 inputs', () => {
  assert.throws(() => evaluateEmissionsCoverage(100, []), /At least one flight segment/);
  assert.throws(
    () =>
      evaluateEmissionsCoverage(-10, [
        { fromAirport: 'JFK', toAirport: 'LAX', hasExactCoordinates: true },
      ]),
    /non-negative finite number/,
  );
});

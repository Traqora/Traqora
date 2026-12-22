import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EMISSIONS_METHODOLOGY_VERSION,
  buildEmissionsMetadata,
  resolveEmissionsMethodology,
} from '../../src/services/emissionsMethodology.ts';

test('resolves versioned flight emissions methodology and emits provenance metadata', () => {
  const methodology = resolveEmissionsMethodology(DEFAULT_EMISSIONS_METHODOLOGY_VERSION);
  const fixedTime = new Date('2026-01-15T12:00:00.000Z');
  const metadata = buildEmissionsMetadata(methodology, fixedTime);

  assert.equal(methodology.version, '2.0.0');
  assert.equal(methodology.emissionsPerKmKg, 0.115);
  assert.deepEqual(metadata, {
    calculationMethod: 'ICAO_CARBON_EMISSIONS_CALCULATOR_V2',
    methodologyVersion: '2.0.0',
    methodologySource: 'ICAO Carbon Emissions Calculator (v2)',
    calculatedAt: '2026-01-15T12:00:00.000Z',
  });
});

test('rejects unknown methodology versions and invalid timestamps', () => {
  assert.throws(
    () => resolveEmissionsMethodology('9.9.9'),
    /Unsupported emissions methodology version/,
  );

  const methodology = resolveEmissionsMethodology('1.0.0');
  assert.throws(
    () => buildEmissionsMetadata(methodology, new Date('invalid')),
    /Invalid emissions calculation timestamp/,
  );
});

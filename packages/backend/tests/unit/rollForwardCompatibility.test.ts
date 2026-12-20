import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyRollForwardCompatibility } from '../../src/services/rollForwardCompatibility.ts';

test('allows additive expand-stage migrations while N and N-1 app versions run', () => {
  const result = verifyRollForwardCompatibility({
    stage: 'expand',
    operations: [
      { type: 'add_nullable_column', table: 'bookings', column: 'fare_tier_v2' },
      { type: 'add_index_concurrently', table: 'bookings', column: 'fare_tier_v2' },
    ],
    activeAppVersions: [
      {
        version: '2.4.0',
        requiredColumns: ['bookings.fare_tier'],
        writtenColumns: ['bookings.fare_tier'],
      },
      {
        version: '2.5.0',
        requiredColumns: ['bookings.fare_tier'],
        writtenColumns: ['bookings.fare_tier', 'bookings.fare_tier_v2'],
      },
    ],
  });

  assert.equal(result.compatible, true);
  assert.deepEqual(result.violations, []);
});

test('blocks destructive or non-backward-compatible migrations in expand and contract stages', () => {
  const expandResult = verifyRollForwardCompatibility({
    stage: 'expand',
    operations: [
      { type: 'add_not_null_column_without_default', table: 'bookings', column: 'currency_v2' },
      { type: 'rename_column_in_place', table: 'bookings', column: 'fare_tier' },
    ],
    activeAppVersions: [],
  });
  assert.equal(expandResult.compatible, false);
  assert.equal(expandResult.violations.length, 2);

  const contractBlocked = verifyRollForwardCompatibility({
    stage: 'contract',
    operations: [{ type: 'drop_column', table: 'bookings', column: 'fare_tier' }],
    activeAppVersions: [
      {
        version: '2.4.0',
        requiredColumns: ['bookings.fare_tier'],
        writtenColumns: [],
      },
    ],
  });
  assert.equal(contractBlocked.compatible, false);

  const contractAllowed = verifyRollForwardCompatibility({
    stage: 'contract',
    operations: [{ type: 'drop_column', table: 'bookings', column: 'fare_tier' }],
    activeAppVersions: [
      {
        version: '2.6.0',
        requiredColumns: ['bookings.fare_tier_v2'],
        writtenColumns: ['bookings.fare_tier_v2'],
      },
    ],
  });
  assert.equal(contractAllowed.compatible, true);
});

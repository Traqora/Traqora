import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SustainabilityPreferencesService,
  applyBookingPriceGuard,
} from '../../src/services/sustainabilityPreferences.ts';

test('manages traveler sustainability display preferences with auto-include disabled', () => {
  const service = new SustainabilityPreferencesService();

  const defaults = service.getPreferences('traveler-1');
  assert.equal(defaults.showEmissionsEstimates, true);
  assert.equal(defaults.showOffsetOptions, true);
  assert.equal(defaults.showUncertaintyDetails, true);
  assert.equal(defaults.autoIncludeOffsetInPrice, false);

  const updated = service.updatePreferences('traveler-1', {
    showOffsetOptions: false,
    showUncertaintyDetails: true,
  });
  assert.equal(updated.showEmissionsEstimates, true);
  assert.equal(updated.showOffsetOptions, false);
  assert.equal(updated.autoIncludeOffsetInPrice, false);

  assert.throws(
    () =>
      service.updatePreferences('traveler-1', {
        autoIncludeOffsetInPrice: true,
      }),
    /cannot be auto-included/,
  );
});

test('booking price guard never adds offset cost without explicit traveler opt-in', () => {
  const withoutOptIn = applyBookingPriceGuard(45000, 1500, false);
  assert.equal(withoutOptIn.offsetIncluded, false);
  assert.equal(withoutOptIn.totalPriceCents, 45000);
  assert.equal(withoutOptIn.priceUnchangedByDisplay, true);

  const withOptIn = applyBookingPriceGuard(45000, 1500, true);
  assert.equal(withOptIn.offsetIncluded, true);
  assert.equal(withOptIn.totalPriceCents, 46500);
});

import {
  assertCheckoutPriceAccepted,
  evaluateProviderReprice,
  REPRICE_REASONS,
} from '../src/services/itineraryRepricing';

describe('Supplier price change confirmation gate (#1084)', () => {
  it('allows checkout when confirmed price matches selected offer', () => {
    const decision = assertCheckoutPriceAccepted(50000, 50000);
    expect(decision).toEqual({
      action: 'capture',
      reason: REPRICE_REASONS.MATCHES_ACCEPTED,
    });
  });

  it('rejects price increases or decreases with 409 until repriceAccepted is true', () => {
    expect(() => assertCheckoutPriceAccepted(50000, 54500)).toThrow(/confirmation is required/i);
    expect(() => assertCheckoutPriceAccepted(50000, 48000, false)).toThrow(
      /confirmation is required/i,
    );

    const accepted = assertCheckoutPriceAccepted(50000, 54500, true);
    expect(accepted).toMatchObject({
      action: 'require_traveler_confirmation',
      deltaCents: 4500,
      direction: 'increase',
    });

    const decreased = evaluateProviderReprice(50000, 48000);
    expect(decreased).toMatchObject({ deltaCents: -2000, direction: 'decrease' });
  });
});

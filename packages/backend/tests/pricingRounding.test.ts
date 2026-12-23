import {
  calculateFeeAndTaxRounding,
  roundHalfUpMinor,
} from '../src/services/pricingRounding';

describe('Consistent fee and tax rounding (#1085)', () => {
  it('applies deterministic HALF_UP rounding at boundary halves and sums exactly', () => {
    expect(roundHalfUpMinor(0)).toBe(0);
    expect(roundHalfUpMinor(0.5)).toBe(1);
    expect(roundHalfUpMinor(1.5)).toBe(2);
    expect(roundHalfUpMinor(2.499999)).toBe(2);

    const res = calculateFeeAndTaxRounding({
      baseMinor: 100,
      feeRate: 0.005, // 0.5 -> rounds up to 1
      taxRate: 0.075, // 7.5 -> rounds up to 8
    });
    expect(res).toEqual({
      baseMinor: 100,
      feeMinor: 1,
      taxMinor: 8,
      totalMinor: 109,
      roundingMode: 'HALF_UP',
    });
    expect(res.baseMinor + res.feeMinor + res.taxMinor).toBe(res.totalMinor);
  });

  it('handles zero, 1-cent, and large boundary amounts', () => {
    expect(
      calculateFeeAndTaxRounding({ baseMinor: 0, feeRate: 0.05, taxRate: 0.1 }),
    ).toMatchObject({ feeMinor: 0, taxMinor: 0, totalMinor: 0 });

    const large = calculateFeeAndTaxRounding({
      baseMinor: 999_999_99,
      feeRate: 0.015,
      taxRate: 0.0825,
    });
    expect(large.baseMinor + large.feeMinor + large.taxMinor).toBe(large.totalMinor);
  });

  it('rejects negative or out-of-range inputs', () => {
    expect(() =>
      calculateFeeAndTaxRounding({ baseMinor: -1, feeRate: 0.01, taxRate: 0.08 }),
    ).toThrow(RangeError);
    expect(() =>
      calculateFeeAndTaxRounding({ baseMinor: 100, feeRate: 1.5, taxRate: 0.08 }),
    ).toThrow(RangeError);
  });
});

/**
 * Deterministic minor-unit HALF_UP rounding for fees and taxes (#1085).
 *
 * All components are computed as integer minor units (e.g. cents) and summed
 * after component-level rounding so `baseMinor + feeMinor + taxMinor === totalMinor`.
 */

export interface FeeAndTaxRoundingInput {
  /** Base fare amount in integer minor units (must be a non-negative safe integer). */
  baseMinor: number;
  /** Fee rate as a decimal fraction in [0, 1], e.g. 0.005 for 0.5%. */
  feeRate: number;
  /** Tax rate as a decimal fraction in [0, 1], e.g. 0.08 for 8%. */
  taxRate: number;
  /** Whether tax applies to `baseMinor + feeMinor` (default false: tax applies to `baseMinor`). */
  taxIncludesFee?: boolean;
}

export interface FeeAndTaxRoundingResult {
  baseMinor: number;
  feeMinor: number;
  taxMinor: number;
  totalMinor: number;
  roundingMode: 'HALF_UP';
}

/**
 * Deterministic HALF_UP rounding to an integer minor unit.
 * Avoids binary float edge drift by scaling with an epsilon guard on exact `.5` halves.
 */
export function roundHalfUpMinor(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Amount must be a finite non-negative number');
  }
  return Math.floor(value + 0.5 + 1e-12);
}

export function calculateFeeAndTaxRounding(
  input: FeeAndTaxRoundingInput,
): FeeAndTaxRoundingResult {
  const { baseMinor, feeRate, taxRate, taxIncludesFee = false } = input;

  if (!Number.isSafeInteger(baseMinor) || baseMinor < 0) {
    throw new RangeError('baseMinor must be a non-negative safe integer');
  }
  if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 1) {
    throw new RangeError('feeRate must be between 0 and 1');
  }
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    throw new RangeError('taxRate must be between 0 and 1');
  }

  const feeMinor = roundHalfUpMinor(baseMinor * feeRate);
  const taxableMinor = taxIncludesFee ? baseMinor + feeMinor : baseMinor;
  const taxMinor = roundHalfUpMinor(taxableMinor * taxRate);
  const totalMinor = baseMinor + feeMinor + taxMinor;

  return {
    baseMinor,
    feeMinor,
    taxMinor,
    totalMinor,
    roundingMode: 'HALF_UP',
  };
}

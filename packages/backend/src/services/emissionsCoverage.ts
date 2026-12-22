export type EmissionsConfidenceLevel = 'high' | 'medium' | 'low';

export type EmissionsSourceCoverage =
  | 'exact_route_coordinates'
  | 'partial_segments'
  | 'fallback_distance_estimate';

export interface RouteSegmentInput {
  fromAirport: string;
  toAirport: string;
  hasExactCoordinates: boolean;
}

export interface EmissionsCoverageSummary {
  isEstimate: true;
  confidenceLevel: EmissionsConfidenceLevel;
  sourceCoverage: EmissionsSourceCoverage;
  totalSegments: number;
  coveredSegments: number;
  missingSegments: Array<{ fromAirport: string; toAirport: string }>;
  coveragePercent: number;
  uncertaintyMarginPercent: number;
  estimateRangeKg: { min: number; max: number };
  disclosureNote: string;
}

export function evaluateEmissionsCoverage(
  totalCO2kg: number,
  segments: RouteSegmentInput[],
): EmissionsCoverageSummary {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error('At least one flight segment is required to evaluate emissions coverage');
  }
  if (!Number.isFinite(totalCO2kg) || totalCO2kg < 0) {
    throw new Error('totalCO2kg must be a non-negative finite number');
  }

  const missingSegments = segments
    .filter((segment) => !segment.hasExactCoordinates)
    .map(({ fromAirport, toAirport }) => ({ fromAirport, toAirport }));

  const coveredSegments = segments.length - missingSegments.length;
  const coveragePercent = Math.round((coveredSegments / segments.length) * 100);

  let sourceCoverage: EmissionsSourceCoverage;
  let confidenceLevel: EmissionsConfidenceLevel;
  let uncertaintyMarginPercent: number;
  let disclosureNote: string;

  if (missingSegments.length === 0) {
    sourceCoverage = 'exact_route_coordinates';
    confidenceLevel = 'high';
    uncertaintyMarginPercent = 10;
    disclosureNote =
      'Estimated from great-circle airport coordinates and cabin class factors (±10% typical variance).';
  } else if (coveredSegments > 0) {
    sourceCoverage = 'partial_segments';
    confidenceLevel = 'medium';
    uncertaintyMarginPercent = 25;
    disclosureNote = `Estimate includes ${missingSegments.length} of ${segments.length} segment(s) without exact route coordinates; displayed value is approximate.`;
  } else {
    sourceCoverage = 'fallback_distance_estimate';
    confidenceLevel = 'low';
    uncertaintyMarginPercent = 40;
    disclosureNote =
      'Route coordinates were unavailable; emissions were approximated using a fallback segment distance and should not be treated as exact.';
  }

  const delta = Math.round((totalCO2kg * uncertaintyMarginPercent) / 100);
  return {
    isEstimate: true,
    confidenceLevel,
    sourceCoverage,
    totalSegments: segments.length,
    coveredSegments,
    missingSegments,
    coveragePercent,
    uncertaintyMarginPercent,
    estimateRangeKg: {
      min: Math.max(0, totalCO2kg - delta),
      max: totalCO2kg + delta,
    },
    disclosureNote,
  };
}

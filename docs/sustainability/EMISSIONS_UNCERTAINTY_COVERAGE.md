# Emissions Estimate Uncertainty and Coverage

**Owner:** Sustainability Engineering Team  
**Implementation:** `packages/backend/src/services/emissionsCoverage.ts`

## Coverage Tiers

Every `CarbonFootprint` payload marks `isEstimate: true` and includes a `coverage` object so clients never present incomplete calculations as exact measurements:

| `sourceCoverage` | `confidenceLevel` | `uncertaintyMarginPercent` | Meaning |
| --- | --- | --- | --- |
| `exact_route_coordinates` | `high` | `10%` | All segments resolved from known airport coordinates. |
| `partial_segments` | `medium` | `25%` | Some segments are missing coordinates and listed in `missingSegments`. |
| `fallback_distance_estimate` | `low` | `40%` | No segment had exact coordinates; fallback distance was used. |

Clients must display `estimateRangeKg` and `disclosureNote` whenever `confidenceLevel !== 'high'`.

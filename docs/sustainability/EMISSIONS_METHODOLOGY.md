# Flight Emissions Methodology Versioning

**Owner:** Sustainability Engineering Team  
**Default Version:** `2.0.0` (`ICAO_CARBON_EMISSIONS_CALCULATOR_V2`)

## Overview

Every displayed flight emissions estimate includes explicit provenance fields produced by `packages/backend/src/services/emissionsMethodology.ts`:

- `calculationMethod`: Canonical methodology identifier (e.g., `ICAO_CARBON_EMISSIONS_CALCULATOR_V2`).
- `methodologyVersion`: Semantic version of the emission factors and cabin-class multipliers.
- `methodologySource`: Authoritative source citation (e.g., `ICAO Carbon Emissions Calculator (v2)`).
- `calculatedAt`: ISO-8601 UTC timestamp recording when the estimate was computed.

## Updating Factors

Never mutate an existing version in `EMISSIONS_METHODOLOGY_REGISTRY`. Register a new semantic version with its `effectiveFrom` date so historical estimates remain reproducible and auditable.

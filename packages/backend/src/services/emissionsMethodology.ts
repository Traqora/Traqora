export interface EmissionsMethodologyDefinition {
  id: string;
  version: string;
  source: string;
  effectiveFrom: string;
  emissionsPerKmKg: number;
  cabinClassFactors: Record<string, number>;
}

export interface EmissionsMetadata {
  calculationMethod: string;
  methodologyVersion: string;
  methodologySource: string;
  calculatedAt: string;
}

export const DEFAULT_EMISSIONS_METHODOLOGY_VERSION = '2.0.0';

export const EMISSIONS_METHODOLOGY_REGISTRY: Record<string, EmissionsMethodologyDefinition> = {
  '2.0.0': {
    id: 'ICAO_CARBON_EMISSIONS_CALCULATOR_V2',
    version: '2.0.0',
    source: 'ICAO Carbon Emissions Calculator (v2)',
    effectiveFrom: '2025-01-01',
    emissionsPerKmKg: 0.115,
    cabinClassFactors: {
      economy: 1,
      premium_economy: 1.3,
      business: 1.5,
      first: 2,
    },
  },
  '1.0.0': {
    id: 'ICAO_CARBON_EMISSIONS_CALCULATOR_V1',
    version: '1.0.0',
    source: 'ICAO Carbon Emissions Calculator (v1)',
    effectiveFrom: '2023-01-01',
    emissionsPerKmKg: 0.12,
    cabinClassFactors: {
      economy: 1,
      premium_economy: 1.25,
      business: 1.5,
      first: 2,
    },
  },
};

export function resolveEmissionsMethodology(
  version: string = DEFAULT_EMISSIONS_METHODOLOGY_VERSION,
): EmissionsMethodologyDefinition {
  const methodology = EMISSIONS_METHODOLOGY_REGISTRY[version];
  if (!methodology) {
    throw new Error(`Unsupported emissions methodology version: ${version}`);
  }
  return methodology;
}

export function buildEmissionsMetadata(
  methodology: EmissionsMethodologyDefinition,
  calculatedAt: Date = new Date(),
): EmissionsMetadata {
  if (Number.isNaN(calculatedAt.getTime())) {
    throw new Error('Invalid emissions calculation timestamp');
  }
  return {
    calculationMethod: methodology.id,
    methodologyVersion: methodology.version,
    methodologySource: methodology.source,
    calculatedAt: calculatedAt.toISOString(),
  };
}

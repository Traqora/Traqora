export type DeploymentEnvironment = 'testnet' | 'production';

export interface DeploymentConfigSnapshot {
  environment: DeploymentEnvironment;
  stellarNetwork: 'TESTNET' | 'PUBLIC';
  horizonUrl: string;
  sorobanRpcUrl: string;
  contracts: Record<string, string>;
  providers: Record<string, string>;
}

export interface ConfigDriftItem {
  field: string;
  severity: 'critical' | 'warning';
  expected: string | undefined;
  actual: string | undefined;
  reason: string;
}

export interface ConfigDriftReport {
  environment: DeploymentEnvironment;
  hasDrift: boolean;
  criticalDrift: boolean;
  drifts: ConfigDriftItem[];
}

const EXPECTED_NETWORK: Record<DeploymentEnvironment, 'TESTNET' | 'PUBLIC'> = {
  testnet: 'TESTNET',
  production: 'PUBLIC',
};

function compareRecord(
  prefix: string,
  expectedMap: Record<string, string>,
  actualMap: Record<string, string>,
  severity: 'critical' | 'warning',
  drifts: ConfigDriftItem[],
): void {
  const keys = new Set([...Object.keys(expectedMap), ...Object.keys(actualMap)]);
  for (const key of [...keys].sort()) {
    const expected = expectedMap[key];
    const actual = actualMap[key];
    if (expected !== actual) {
      drifts.push({
        field: `${prefix}.${key}`,
        severity,
        expected,
        actual,
        reason:
          actual === undefined
            ? `Missing ${prefix} configuration entry "${key}"`
            : expected === undefined
              ? `Unexpected unapproved ${prefix} entry "${key}"`
              : `${prefix} "${key}" differs from approved configuration`,
      });
    }
  }
}

export function detectConfigDrift(
  approved: DeploymentConfigSnapshot,
  runtime: DeploymentConfigSnapshot,
): ConfigDriftReport {
  if (!EXPECTED_NETWORK[approved.environment]) {
    throw new Error(`Unsupported deployment environment: ${approved.environment}`);
  }

  const drifts: ConfigDriftItem[] = [];

  if (approved.environment !== runtime.environment) {
    drifts.push({
      field: 'environment',
      severity: 'critical',
      expected: approved.environment,
      actual: runtime.environment,
      reason: 'Runtime environment does not match approved deployment target',
    });
  }

  const requiredNetwork = EXPECTED_NETWORK[approved.environment];
  if (runtime.stellarNetwork !== requiredNetwork || approved.stellarNetwork !== runtime.stellarNetwork) {
    drifts.push({
      field: 'stellarNetwork',
      severity: 'critical',
      expected: requiredNetwork,
      actual: runtime.stellarNetwork,
      reason: `Runtime Stellar network must be ${requiredNetwork} for ${approved.environment}`,
    });
  }

  if (approved.horizonUrl !== runtime.horizonUrl) {
    drifts.push({
      field: 'horizonUrl',
      severity: 'critical',
      expected: approved.horizonUrl,
      actual: runtime.horizonUrl,
      reason: 'Runtime Horizon URL differs from approved configuration',
    });
  }

  if (approved.sorobanRpcUrl !== runtime.sorobanRpcUrl) {
    drifts.push({
      field: 'sorobanRpcUrl',
      severity: 'critical',
      expected: approved.sorobanRpcUrl,
      actual: runtime.sorobanRpcUrl,
      reason: 'Runtime Soroban RPC URL differs from approved configuration',
    });
  }

  compareRecord('contracts', approved.contracts, runtime.contracts, 'critical', drifts);
  compareRecord('providers', approved.providers, runtime.providers, 'warning', drifts);

  return {
    environment: approved.environment,
    hasDrift: drifts.length > 0,
    criticalDrift: drifts.some((d) => d.severity === 'critical'),
    drifts,
  };
}

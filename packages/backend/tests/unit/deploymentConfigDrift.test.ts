import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectConfigDrift,
  type DeploymentConfigSnapshot,
} from '../../src/services/deploymentConfigDrift.ts';

const approvedProd: DeploymentConfigSnapshot = {
  environment: 'production',
  stellarNetwork: 'PUBLIC',
  horizonUrl: 'https://horizon.stellar.org',
  sorobanRpcUrl: 'https://mainnet.sorobanrpc.com',
  contracts: {
    escrow: 'CESCROW_MAINNET_001',
    loyalty: 'CLOYALTY_MAINNET_001',
  },
  providers: {
    flightApi: 'amadeus-prod',
    paymentGateway: 'stripe-live',
  },
};

test('reports no drift when runtime matches approved production snapshot', () => {
  const report = detectConfigDrift(approvedProd, structuredClone(approvedProd));
  assert.equal(report.hasDrift, false);
  assert.equal(report.criticalDrift, false);
  assert.deepEqual(report.drifts, []);
});

test('detects critical testnet/production network and contract drift', () => {
  const drifted: DeploymentConfigSnapshot = {
    ...structuredClone(approvedProd),
    stellarNetwork: 'TESTNET',
    contracts: {
      escrow: 'CESCROW_TESTNET_999',
      loyalty: 'CLOYALTY_MAINNET_001',
    },
    providers: {
      flightApi: 'amadeus-sandbox',
      paymentGateway: 'stripe-live',
    },
  };

  const report = detectConfigDrift(approvedProd, drifted);
  assert.equal(report.hasDrift, true);
  assert.equal(report.criticalDrift, true);
  assert.deepEqual(
    report.drifts.map((d) => d.field),
    ['stellarNetwork', 'contracts.escrow', 'providers.flightApi'],
  );
});

test('rejects unsupported environments', () => {
  assert.throws(
    () =>
      detectConfigDrift(
        { ...approvedProd, environment: 'staging' as any },
        approvedProd,
      ),
    /Unsupported deployment environment/,
  );
});

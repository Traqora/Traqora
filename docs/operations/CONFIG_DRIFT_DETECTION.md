# Testnet and Production Configuration Drift Detection

**Owner:** Platform & Release Operations Team  
**Implementation:** `packages/backend/src/services/deploymentConfigDrift.ts`

## Pre-Release Verification

Before deploying to `testnet` or `production`, compare the approved `DeploymentConfigSnapshot` against the runtime snapshot using `detectConfigDrift(approved, runtime)`:

- **Critical drift (blocks release):** Environment mismatch, wrong `stellarNetwork` (`TESTNET` vs `PUBLIC`), `horizonUrl` / `sorobanRpcUrl` mismatch, or any missing/unexpected/mismatched `contracts.*` ID.
- **Warning drift (requires sign-off):** Any difference in `providers.*` settings.

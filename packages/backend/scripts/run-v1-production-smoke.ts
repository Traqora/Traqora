import {
  runV1ProductionSmoke,
  type V1ProductionSmokeInput,
} from '../src/utils/v1ProductionSmoke';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main(): Promise<void> {
  const network = required('STELLAR_NETWORK') as V1ProductionSmokeInput['stellar']['network'];
  const contractIds = {
    booking: process.env.BOOKING_CONTRACT_ID,
    airline: process.env.AIRLINE_CONTRACT_ID,
    refund: process.env.REFUND_CONTRACT_ID,
    loyalty: process.env.LOYALTY_CONTRACT_ID,
    governance: process.env.GOVERNANCE_CONTRACT_ID,
    token: process.env.TOKEN_CONTRACT_ID,
    flightRegistry: process.env.FLIGHT_REGISTRY_CONTRACT_ID,
  };
  const input: V1ProductionSmokeInput = {
    baseUrl: required('SMOKE_BASE_URL'),
    accessToken: required('SMOKE_ACCESS_TOKEN'),
    bookingId: required('SMOKE_BOOKING_ID'),
    search: {
      origin: required('SMOKE_SEARCH_ORIGIN').toUpperCase(),
      destination: required('SMOKE_SEARCH_DESTINATION').toUpperCase(),
      date: required('SMOKE_SEARCH_DATE'),
    },
    stellar: {
      network,
      passphrase: process.env.STELLAR_NETWORK_PASSPHRASE,
      horizonUrl: required('HORIZON_URL'),
      sorobanRpcUrl: required('SOROBAN_RPC_URL'),
      contractsNetwork: process.env.CONTRACTS_NETWORK as V1ProductionSmokeInput['stellar']['contractsNetwork'],
      contractIds,
    },
    timeoutMs: process.env.SMOKE_TIMEOUT_MS ? Number(process.env.SMOKE_TIMEOUT_MS) : 10_000,
  };

  const checks = await runV1ProductionSmoke(input);
  for (const check of checks) {
    process.stdout.write(`${check.passed ? 'PASS' : 'FAIL'} ${check.name}${check.detail ? ` (${check.detail})` : ''}\n`);
  }
  if (checks.some((check) => !check.passed)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Production smoke check failed'}\n`);
  process.exitCode = 1;
});

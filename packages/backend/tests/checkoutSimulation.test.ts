import * as StellarSdk from '@stellar/stellar-sdk';
import {
  classifySimulationError,
  simulateCheckoutContractInvocation,
} from '../src/services/soroban';

const SOURCE = 'GDMVEPX5MQV3OFOSNOXQTBFZLX72HCNJ5QHLBWBQKRQTAOFT3LHLPW7U';
const CONTRACT = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';

function sampleXdr() {
  return new StellarSdk.TransactionBuilder(new StellarSdk.Account(SOURCE, '0'), {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  })
    .addOperation(
      new StellarSdk.Contract(CONTRACT).call(
        'create_booking',
        StellarSdk.nativeToScVal(1, { type: 'u64' }),
      ),
    )
    .setTimeout(300)
    .build()
    .toXDR();
}

describe('Checkout contract invocation simulation (#1125)', () => {
  it('returns structured resource estimates when simulation succeeds', async () => {
    const res = await simulateCheckoutContractInvocation({
      unsignedXdr: sampleXdr(),
      networkPassphrase: StellarSdk.Networks.TESTNET,
      simulateFn: async () => ({
        minResourceFee: '4200',
        latestLedger: 9001,
        cost: { cpuIns: '50000', memBytes: '8192' },
      }),
    });

    expect(res).toEqual({
      status: 'success',
      success: true,
      minResourceFeeStroops: 4200,
      latestLedger: 9001,
      instructions: 50000,
      memoryBytes: 8192,
      actionableError: null,
    });
  });

  it('reports INVALID_XDR for unreadable envelopes and actionable errors for failed simulations', async () => {
    const invalid = await simulateCheckoutContractInvocation({
      unsignedXdr: 'bad-xdr',
      networkPassphrase: StellarSdk.Networks.TESTNET,
    });
    expect(invalid.success).toBe(false);
    expect(invalid.actionableError?.code).toBe('INVALID_XDR');

    const insufficient = await simulateCheckoutContractInvocation({
      unsignedXdr: sampleXdr(),
      networkPassphrase: StellarSdk.Networks.TESTNET,
      simulateFn: async () => ({ error: 'HostError: insufficient balance' }),
    });
    expect(insufficient.success).toBe(false);
    expect(insufficient.actionableError?.code).toBe('INSUFFICIENT_BALANCE');

    expect(classifySimulationError('tx_bad_seq').code).toBe('BAD_SEQUENCE');
  });
});

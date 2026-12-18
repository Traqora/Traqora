import { Account, Keypair, Memo, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import crypto from 'crypto';
import { StandardXdrAdapter } from './WalletSignatureAdapter';

describe('StandardXdrAdapter', () => {
  const adapter = new StandardXdrAdapter();
  const message = 'Traqora wallet sign-in\nDomain: localhost\nNonce: one-time';
  const networkPassphrase = Networks.TESTNET;
  const signer = Keypair.random();

  const signedXdr = (keypair = signer, memo = message) => {
    const transaction = new TransactionBuilder(new Account(keypair.publicKey(), '1'), {
      fee: '100',
      networkPassphrase,
    })
      .addMemo(Memo.hash(crypto.createHash('sha256').update(memo).digest('hex')))
      .setTimeout(30)
      .build();
    transaction.sign(keypair);
    return transaction.toXDR();
  };

  it('accepts a valid signature over the exact challenge memo from the claimed wallet', async () => {
    await expect(
      adapter.verify(signedXdr(), signer.publicKey(), message, networkPassphrase),
    ).resolves.toBe(true);
  });

  it('rejects a different memo or wallet address', async () => {
    await expect(
      adapter.verify(signedXdr(), signer.publicKey(), `${message}\nchanged`, networkPassphrase),
    ).resolves.toBe(false);
    await expect(
      adapter.verify(signedXdr(), Keypair.random().publicKey(), message, networkPassphrase),
    ).resolves.toBe(false);
  });

  it('rejects malformed or network-unbound XDR', async () => {
    await expect(adapter.verify('not-xdr', signer.publicKey(), message, networkPassphrase)).resolves.toBe(false);
    await expect(adapter.verify(signedXdr(), signer.publicKey(), message, '')).resolves.toBe(false);
  });
});
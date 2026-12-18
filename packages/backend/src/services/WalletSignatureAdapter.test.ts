import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import crypto from 'crypto';
import { StandardXdrAdapter } from './WalletSignatureAdapter';

describe('StandardXdrAdapter', () => {
  const adapter = new StandardXdrAdapter();
  const message = 'Traqora wallet sign-in\nDomain: localhost\nNonce: one-time';
  const networkPassphrase = Networks.TESTNET;
  const signer = Keypair.random();

  const signedXdr = (keypair = signer, challenge = message) => {
    const memoHash = crypto.createHash('sha256').update(challenge).digest('hex');
    const transaction = new TransactionBuilder(new Account(keypair.publicKey(), '1'), {
      fee: '100',
      networkPassphrase,
    })
      .addMemo(Memo.hash(memoHash))
      .setTimeout(30)
      .build();
    transaction.sign(keypair);
    return transaction.toXDR();
  };

  it('accepts a valid signature over the challenge hash from the claimed wallet', async () => {
    await expect(
      adapter.verify(signedXdr(), signer.publicKey(), message, networkPassphrase),
    ).resolves.toBe(true);
  });

  it('rejects a changed challenge or different source address', async () => {
    await expect(
      adapter.verify(signedXdr(), signer.publicKey(), `${message}-changed`, networkPassphrase),
    ).resolves.toBe(false);
    await expect(
      adapter.verify(signedXdr(), Keypair.random().publicKey(), message, networkPassphrase),
    ).resolves.toBe(false);
  });

  it('rejects malformed XDR and missing network context', async () => {
    await expect(adapter.verify('not-xdr', signer.publicKey(), message, networkPassphrase)).resolves.toBe(false);
    await expect(adapter.verify(signedXdr(), signer.publicKey(), message, '')).resolves.toBe(false);
  });

  it('rejects a signed challenge transaction that also contains an operation', async () => {
    const transaction = new TransactionBuilder(new Account(signer.publicKey(), '1'), {
      fee: '100',
      networkPassphrase,
    })
      .addOperation(Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: '1',
      }))
      .addMemo(Memo.hash(crypto.createHash('sha256').update(message).digest('hex')))
      .setTimeout(30)
      .build();
    transaction.sign(signer);

    await expect(
      adapter.verify(transaction.toXDR(), signer.publicKey(), message, networkPassphrase),
    ).resolves.toBe(false);
  });
});
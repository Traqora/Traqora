import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import crypto from 'crypto';
import { getLogger } from './logger';

const logger = getLogger({ component: 'wallet-signature-adapter' });

/**
 * Interface for wallet-specific signature extraction logic.
 * SEP-10 requires verifying a signed Transaction Envelope (XDR),
 * but some wallets implementations diverge.
 */
export interface IWalletSignatureAdapter {
    verify(signatureOrXdr: string, publicKey: string, message?: string, networkPassphrase?: string): Promise<boolean>;
}

/**
 * Strategy for wallets that return a signed XDR (Freighter, Rabet).
 */
export class StandardXdrAdapter implements IWalletSignatureAdapter {
    async verify(xdr: string, publicKey: string, message?: string, networkPassphrase?: string): Promise<boolean> {
        try {
            if (!message || !networkPassphrase) return false;

            const transaction = TransactionBuilder.fromXDR(xdr, networkPassphrase);
            const expectedMemoHash = crypto.createHash('sha256').update(message).digest();
            const memoHash = transaction.memo.value;
            if (
                transaction.source !== publicKey ||
                transaction.operations.length !== 0 ||
                transaction.memo.type !== 'hash' ||
                !Buffer.isBuffer(memoHash) ||
                !memoHash.equals(expectedMemoHash)
            ) {
                return false;
            }

            const keypair = Keypair.fromPublicKey(publicKey);
            const transactionHash = transaction.hash();
            return transaction.signatures.some(({ signature }) =>
                keypair.verify(transactionHash, signature),
            );
        } catch (e) {
            logger.error('StandardXdrAdapter verification failed', { error: e });
            return false;
        }
    }
}

/**
 * Strategy for Albedo, which often returns a separate signature string.
 */
export class AlbedoAdapter implements IWalletSignatureAdapter {
    async verify(signature: string, publicKey: string, message: string): Promise<boolean> {
        try {
            const keypair = Keypair.fromPublicKey(publicKey);
            // Albedo signatures are typically base64 encoded
            return keypair.verify(Buffer.from(message), Buffer.from(signature, 'base64'));
        } catch (e) {
            logger.error('AlbedoAdapter verification failed', { error: e });
            return false;
        }
    }
}

/**
 * Context class to select the correct strategy at runtime.
 */
export class WalletAuthFactory {
    private static adapters: Record<string, IWalletSignatureAdapter> = {
        freighter: new StandardXdrAdapter(),
        rabet: new StandardXdrAdapter(),
        albedo: new AlbedoAdapter(),
    };

    static getAdapter(walletType: string): IWalletSignatureAdapter {
        const adapter = this.adapters[walletType.toLowerCase()];
        if (!adapter) throw new Error(`Unsupported wallet type: ${walletType}`);
        return adapter;
    }
}

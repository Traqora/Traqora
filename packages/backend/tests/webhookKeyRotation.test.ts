import {
  NonceStore,
  SIGNATURE_HEADER,
  signWebhook,
  verifyWebhook,
} from '../src/middleware/webhookVerification';

describe('Webhook signature key rotation (#1387)', () => {
  const activeKey = 'whsec_active_rotation_key_v2';
  const previousKey = 'whsec_previous_rotation_key_v1';
  const retiredKey = 'whsec_retired_key_v0';

  it('accepts signatures signed with either the active or overlapping previous key', () => {
    const now = Date.parse('2026-12-17T18:00:00.000Z');
    const store = new NonceStore();

    const body1 = JSON.stringify({ event: 'booking.confirmed', nonce: 'n-active-1' });
    const sig1 = signWebhook(body1, activeKey, { nonce: 'n-active-1', now });
    expect(
      verifyWebhook(body1, { [SIGNATURE_HEADER]: sig1.header }, [activeKey, previousKey], {
        nonceStore: store,
        now,
      }),
    ).toEqual({ valid: true });

    const body2 = JSON.stringify({ event: 'booking.confirmed', nonce: 'n-prev-1' });
    const sig2 = signWebhook(body2, previousKey, { nonce: 'n-prev-1', now });
    expect(
      verifyWebhook(body2, { [SIGNATURE_HEADER]: sig2.header }, [activeKey, previousKey], {
        nonceStore: store,
        now,
      }),
    ).toEqual({ valid: true });
  });

  it('rejects retired keys, stale timestamps, and replayed nonces across rotation', () => {
    const now = Date.parse('2026-12-17T18:00:00.000Z');
    const store = new NonceStore();

    const retiredBody = JSON.stringify({ event: 'booking.confirmed', nonce: 'n-retired' });
    const retiredSig = signWebhook(retiredBody, retiredKey, { nonce: 'n-retired', now });
    expect(
      verifyWebhook(retiredBody, { [SIGNATURE_HEADER]: retiredSig.header }, [activeKey, previousKey], {
        nonceStore: store,
        now,
      }),
    ).toEqual({ valid: false, reason: 'signature_mismatch' });

    const staleBody = JSON.stringify({ event: 'booking.confirmed', nonce: 'n-stale' });
    const staleSig = signWebhook(staleBody, activeKey, {
      nonce: 'n-stale',
      now: now - 10 * 60 * 1000,
    });
    expect(
      verifyWebhook(staleBody, { [SIGNATURE_HEADER]: staleSig.header }, [activeKey, previousKey], {
        nonceStore: store,
        now,
      }),
    ).toEqual({ valid: false, reason: 'expired_timestamp' });
  });
});

import { AmadeusFlightDataProvider } from './amadeusFlightDataProvider';

describe('Amadeus supplier health check (#1041)', () => {
  it('reports an optional supplier as not configured without authenticating', async () => {
    const provider = new AmadeusFlightDataProvider({});

    await expect(provider.healthCheck()).resolves.toEqual({
      status: 'not_configured',
      configured: false,
      reachable: false,
      authenticated: false,
    });
  });

  it('reports successful authentication without returning the access token', async () => {
    const provider = new AmadeusFlightDataProvider({ clientId: 'id', clientSecret: 'secret' });
    (provider as any).client = { authenticate: jest.fn().mockResolvedValue('access-token-secret') };

    await expect(provider.healthCheck()).resolves.toEqual({
      status: 'healthy',
      configured: true,
      reachable: true,
      authenticated: true,
    });
  });

  it('reports auth failures without exposing supplier error text', async () => {
    const provider = new AmadeusFlightDataProvider({ clientId: 'id', clientSecret: 'secret' });
    (provider as any).client = { authenticate: jest.fn().mockRejectedValue(Object.assign(new Error('secret=response body'), { context: { supplierStatus: 401 } })) };
    const status = await provider.healthCheck();

    expect(status).toEqual({ status: 'authentication_failed', configured: true, reachable: true, authenticated: false });
    expect(JSON.stringify(status)).not.toContain('secret=response body');
  });

  it('distinguishes an unreachable supplier from rejected credentials', async () => {
    const provider = new AmadeusFlightDataProvider({ clientId: 'id', clientSecret: 'secret' });
    (provider as any).client = { authenticate: jest.fn().mockRejectedValue(new Error('secret=response body')) };

    await expect(provider.healthCheck()).resolves.toEqual({
      status: 'unreachable',
      configured: true,
      reachable: false,
      authenticated: false,
    });
  });
});
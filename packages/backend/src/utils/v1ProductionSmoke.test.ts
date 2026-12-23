import { Networks, StrKey } from '@stellar/stellar-sdk';
import { runV1ProductionSmoke, type V1ProductionSmokeInput } from './v1ProductionSmoke';

const contractId = (fill: number) => StrKey.encodeContract(new Uint8Array(32).fill(fill));

const validInput = (): V1ProductionSmokeInput => ({
  baseUrl: 'https://api.example.com/',
  accessToken: 'read-only-smoke-token',
  bookingId: 'booking-123',
  search: { origin: 'JFK', destination: 'LHR', date: '2027-06-01' },
  stellar: {
    network: 'production',
    passphrase: Networks.PUBLIC,
    horizonUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: 'https://soroban-rpc.stellar.org',
    contractsNetwork: 'mainnet',
    contractIds: {
      booking: contractId(1),
      airline: contractId(2),
      refund: contractId(3),
      loyalty: contractId(4),
      governance: contractId(5),
      token: contractId(6),
      flightRegistry: contractId(7),
    },
  },
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('runV1ProductionSmoke', () => {
  it('checks network, dependencies, search, and an existing booking using GET only', async () => {
    const fetcher = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.method).toBe('GET');
      if (url.pathname === '/health/services') {
        return jsonResponse(200, {
          overall: 'operational',
          services: { database: { healthy: true }, redis: { healthy: true }, stellar: { healthy: true } },
        });
      }
      if (url.pathname === '/api/v1/flights/search') {
        expect(url.searchParams.get('from')).toBe('JFK');
        expect(url.searchParams.get('to')).toBe('LHR');
        return jsonResponse(200, { success: true, data: [] });
      }
      expect(url.pathname).toBe('/api/v1/bookings/booking-123');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer read-only-smoke-token');
      return jsonResponse(200, { success: true, data: { id: 'booking-123' } });
    }) as unknown as typeof fetch;

    const results = await runV1ProductionSmoke(validInput(), fetcher);

    expect(results.map(({ name, passed }) => [name, passed])).toEqual([
      ['stellar-network', true],
      ['service-health', true],
      ['flight-search', true],
      ['booking-read', true],
    ]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('reports bad dependency, search, and booking responses as failures', async () => {
    const fetcher = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === '/health/services') return jsonResponse(503, { overall: 'degraded' });
      if (pathname === '/api/v1/flights/search') return jsonResponse(503, { error: 'unavailable' });
      return jsonResponse(404, { success: false });
    }) as unknown as typeof fetch;

    const results = await runV1ProductionSmoke(validInput(), fetcher);

    expect(results.map(({ passed }) => passed)).toEqual([true, false, false, false]);
  });

  it('flags a mismatched wallet network and does not send a booking or create request', async () => {
    const input = validInput();
    input.stellar.contractsNetwork = 'testnet';
    const fetcher = jest.fn(async () => jsonResponse(200, { success: true, data: [] }));

    const results = await runV1ProductionSmoke(input, fetcher as unknown as typeof fetch);

    expect(results[0]).toMatchObject({ name: 'stellar-network', passed: false });
    expect(fetcher).toHaveBeenCalledTimes(3);
    fetcher.mock.calls.forEach((call: any[]) => expect(call[1]?.method).toBe('GET'));
  });

  it('rejects missing read-only booking credentials and non-HTTPS targets before requests', async () => {
    const fetcher = jest.fn();
    const input = validInput();
    input.accessToken = '';
    await expect(runV1ProductionSmoke(input, fetcher as unknown as typeof fetch)).rejects.toThrow('SMOKE_ACCESS_TOKEN is required');

    input.accessToken = 'token';
    input.baseUrl = 'http://api.example.com';
    await expect(runV1ProductionSmoke(input, fetcher as unknown as typeof fetch)).rejects.toThrow('SMOKE_BASE_URL must be an HTTPS origin');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

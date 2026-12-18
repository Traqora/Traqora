import {
  validateStellarConfiguration,
  type StellarNetwork,
} from '../config/stellarNetwork';

export interface V1ProductionSmokeInput {
  baseUrl: string;
  accessToken: string;
  bookingId: string;
  search: { origin: string; destination: string; date: string };
  stellar: {
    network: StellarNetwork;
    passphrase?: string;
    horizonUrl: string;
    sorobanRpcUrl: string;
    contractsNetwork?: StellarNetwork;
    contractIds: Record<string, string | undefined>;
  };
  timeoutMs?: number;
}

export interface V1ProductionSmokeCheck {
  name: 'stellar-network' | 'service-health' | 'flight-search' | 'booking-read';
  passed: boolean;
  statusCode?: number;
  detail?: string;
}

type FetchLike = typeof fetch;

function normalizeBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('SMOKE_BASE_URL must be an absolute HTTPS URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('SMOKE_BASE_URL must be an HTTPS origin without credentials, path, query, or fragment');
  }
  return url.toString().replace(/\/$/, '');
}

function validateInput(input: V1ProductionSmokeInput): string {
  if (!input.accessToken.trim()) throw new Error('SMOKE_ACCESS_TOKEN is required');
  if (!input.bookingId.trim()) throw new Error('SMOKE_BOOKING_ID is required');
  if (!/^[A-Z]{3}$/.test(input.search.origin) || !/^[A-Z]{3}$/.test(input.search.destination)) {
    throw new Error('SMOKE_SEARCH_ORIGIN and SMOKE_SEARCH_DESTINATION must be three-letter uppercase airport codes');
  }
  if (input.search.origin === input.search.destination) {
    throw new Error('Smoke search origin and destination must differ');
  }
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(input.search.date)
    ? new Date(`${input.search.date}T00:00:00Z`)
    : undefined;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== input.search.date) {
    throw new Error('SMOKE_SEARCH_DATE must be a valid YYYY-MM-DD date');
  }
  if (!['production', 'mainnet', 'testnet', 'standalone'].includes(input.stellar.network)) {
    throw new Error('STELLAR_NETWORK must be production, mainnet, testnet, or standalone');
  }
  return normalizeBaseUrl(input.baseUrl);
}

function checkStellarNetwork(input: V1ProductionSmokeInput['stellar']): V1ProductionSmokeCheck {
  const issues = validateStellarConfiguration({
    stellarNetwork: input.network,
    stellarNetworkPassphrase: input.passphrase,
    horizonUrl: input.horizonUrl,
    sorobanRpcUrl: input.sorobanRpcUrl,
    contractsNetwork: input.contractsNetwork,
    contractIds: input.contractIds,
    requireContractsNetwork: true,
    requireContractIds: true,
  });
  return issues.length === 0
    ? { name: 'stellar-network', passed: true }
    : { name: 'stellar-network', passed: false, detail: issues.map(({ code }) => code).join(', ') };
}

async function getJson(
  fetcher: FetchLike,
  url: string,
  token: string | undefined,
  timeoutMs: number,
): Promise<{ status: number; body: any }> {
  const response = await fetcher(url, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}`, Accept: 'application/json' } : { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  let body: any;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return { status: response.status, body };
}

async function probe(
  name: Extract<V1ProductionSmokeCheck['name'], 'service-health' | 'flight-search' | 'booking-read'>,
  run: () => Promise<boolean>,
): Promise<V1ProductionSmokeCheck> {
  try {
    return { name, passed: await run() };
  } catch {
    // Do not include exception messages: they can contain endpoint or request data.
    return { name, passed: false, detail: 'request failed or returned an invalid response' };
  }
}

/** Read-only V1 production checks. This function issues GET requests only. */
export async function runV1ProductionSmoke(
  input: V1ProductionSmokeInput,
  fetcher: FetchLike = fetch,
): Promise<V1ProductionSmokeCheck[]> {
  const baseUrl = validateInput(input);
  const timeoutMs = input.timeoutMs ?? 10_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error('SMOKE_TIMEOUT_MS must be a positive integer');

  const health = probe('service-health', async () => {
    const { status, body } = await getJson(fetcher, `${baseUrl}/health/services`, undefined, timeoutMs);
    return status === 200 && body?.overall === 'operational' &&
      ['database', 'redis', 'stellar'].every((service) => body.services?.[service]?.healthy === true);
  });

  const searchUrl = new URL(`${baseUrl}/api/v1/flights/search`);
  searchUrl.searchParams.set('from', input.search.origin);
  searchUrl.searchParams.set('to', input.search.destination);
  searchUrl.searchParams.set('date', input.search.date);
  searchUrl.searchParams.set('passengers', '1');
  const search = probe('flight-search', async () => {
    const { status, body } = await getJson(fetcher, searchUrl.toString(), undefined, timeoutMs);
    return status === 200 && Array.isArray(body?.data);
  });

  const booking = probe('booking-read', async () => {
    const id = encodeURIComponent(input.bookingId);
    const { status, body } = await getJson(fetcher, `${baseUrl}/api/v1/bookings/${id}`, input.accessToken, timeoutMs);
    return status === 200 && body?.success === true && body?.data?.id === input.bookingId;
  });

  return [checkStellarNetwork(input.stellar), ...(await Promise.all([health, search, booking]))];
}

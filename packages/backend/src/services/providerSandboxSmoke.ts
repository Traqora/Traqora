/**
 * Credential-safe airline-provider sandbox smoke checks (#916, #1047).
 *
 * Validates authentication, a minimal search and an offer lookup for each
 * configured provider before deployment promotion. Secrets are never logged.
 *
 * No booking side effects: requests go only to the known sandbox hosts below,
 * and only to the token, search and pricing endpoints. Pricing re-quotes an
 * offer; it does not hold inventory or create an order.
 *
 * Expected behavior
 * -----------------
 * - Unconfigured providers are skipped (`skipped: true`).
 * - Configured providers authenticate, run a one-offer search, then look up the
 *   returned offer through the pricing endpoint.
 * - Success requires a 2xx auth response, at least one offer with an id, and a
 *   priced offer in the lookup response.
 *
 * Failure / retry cases
 * ---------------------
 * - A non-sandbox base URL fails before any request, so credentials are not sent.
 * - Auth 4xx/5xx or network errors fail the provider.
 * - Search and lookup failures each retry once, then fail.
 * - Logs include provider name and status only — never client secrets or tokens.
 */

export interface ProviderSandboxConfig {
  name: string;
  clientId?: string;
  clientSecret?: string;
  baseUrl: string;
  /** Minimal search used after auth. */
  searchPath?: string;
  searchParams?: Record<string, string>;
}

export interface ProviderSmokeResult {
  provider: string;
  skipped: boolean;
  success: boolean;
  authenticated?: boolean;
  searchOk?: boolean;
  lookupOk?: boolean;
  attempts: number;
  error?: string;
}

export interface HttpResponse {
  status: number;
  data?: unknown;
}

export type SmokeHttpClient = (
  method: "POST" | "GET",
  url: string,
  init: {
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<HttpResponse>;

const SANDBOX_HOSTS = new Set(["test.api.amadeus.com"]);
const DEFAULT_SEARCH_PATH = "/v2/shopping/flight-offers";
const OFFER_LOOKUP_PATH = "/v1/shopping/flight-offers/pricing";
const SEARCH_LEAD_DAYS = 30;

/** Dated relative to today, because suppliers reject departures in the past. */
function defaultSearchParams(now: Date = new Date()): Record<string, string> {
  const departure = new Date(now.getTime() + SEARCH_LEAD_DAYS * 24 * 60 * 60 * 1000);
  return {
    originLocationCode: "JFK",
    destinationLocationCode: "LAX",
    departureDate: departure.toISOString().slice(0, 10),
    adults: "1",
    max: "1",
  };
}

/** True only for an https URL on a known supplier sandbox host. */
export function isSandboxUrl(baseUrl: string): boolean {
  try {
    const { protocol, host } = new URL(baseUrl);
    return protocol === "https:" && SANDBOX_HOSTS.has(host);
  } catch {
    return false;
  }
}

function redactError(message: string, secretValues: string[]): string {
  let out = message;
  for (const secret of secretValues) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function extractAccessToken(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const token = (data as { access_token?: unknown }).access_token;
  return typeof token === "string" && token.length > 0 ? token : null;
}

interface SearchPayload {
  data?: { id?: unknown }[];
}

interface LookupPayload {
  data?: { flightOffers?: { price?: { grandTotal?: unknown } }[] };
}

function firstOffer(data: unknown): { id?: unknown } | null {
  const offers = (data as SearchPayload | null | undefined)?.data;
  const offer = Array.isArray(offers) ? offers[0] : undefined;
  return offer && typeof offer.id === "string" && offer.id ? offer : null;
}

function lookupLooksValid(data: unknown): boolean {
  const offers = (data as LookupPayload | null | undefined)?.data?.flightOffers;
  return Array.isArray(offers) && Number(offers[0]?.price?.grandTotal) > 0;
}

export function isProviderConfigured(config: ProviderSandboxConfig): boolean {
  return Boolean(config.clientId && config.clientSecret && config.baseUrl);
}

export async function smokeCheckProvider(
  config: ProviderSandboxConfig,
  http: SmokeHttpClient,
  log: (event: Record<string, unknown>) => void = () => undefined,
): Promise<ProviderSmokeResult> {
  const secrets = [config.clientId || "", config.clientSecret || ""];
  if (!isProviderConfigured(config)) {
    log({ provider: config.name, event: "skipped", reason: "not_configured" });
    return {
      provider: config.name,
      skipped: true,
      success: true,
      attempts: 0,
    };
  }

  if (!isSandboxUrl(config.baseUrl)) {
    log({ provider: config.name, event: "refused", reason: "not_a_sandbox_url" });
    return {
      provider: config.name,
      skipped: false,
      success: false,
      attempts: 0,
      error: "Base URL is not a known supplier sandbox",
    };
  }

  const tokenUrl = `${config.baseUrl.replace(/\/$/, "")}/v1/security/oauth2/token`;
  let attempts = 0;
  try {
    attempts += 1;
    const auth = await http("POST", tokenUrl, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.clientId as string,
        client_secret: config.clientSecret as string,
      }).toString(),
    });
    const accessToken = extractAccessToken(auth.data);
    if (auth.status < 200 || auth.status >= 300 || !accessToken) {
      log({
        provider: config.name,
        event: "auth_failed",
        status: auth.status,
      });
      return {
        provider: config.name,
        skipped: false,
        success: false,
        authenticated: false,
        attempts,
        error: `Authentication failed with status ${auth.status}`,
      };
    }

    secrets.push(accessToken);
    const searchPath = config.searchPath || DEFAULT_SEARCH_PATH;
    const params = new URLSearchParams(config.searchParams || defaultSearchParams());
    const baseUrl = config.baseUrl.replace(/\/$/, "");
    const authorization = { Authorization: `Bearer ${accessToken}` };

    /** Run one read, retrying once. Returns the accepted value or the last error. */
    const read = async <T>(
      label: string,
      request: () => Promise<HttpResponse>,
      accept: (data: unknown) => T | null,
    ): Promise<{ value: T } | { error: string }> => {
      let error = "";
      for (let attempt = 0; attempt < 2; attempt += 1) {
        attempts += 1;
        try {
          const response = await request();
          const ok = response.status >= 200 && response.status < 300;
          const value = ok ? accept(response.data) : null;
          if (value) return { value };
          error = ok
            ? `${label} returned no usable offer`
            : `${label} failed with status ${response.status}`;
        } catch (err) {
          error = redactError(err instanceof Error ? err.message : String(err), secrets);
        }
      }
      return { error };
    };

    const search = await read(
      "Search",
      () => http("GET", `${baseUrl}${searchPath}?${params.toString()}`, { headers: authorization }),
      firstOffer,
    );
    if ("error" in search) {
      log({ provider: config.name, event: "search_failed", error: search.error });
      return {
        provider: config.name,
        skipped: false,
        success: false,
        authenticated: true,
        searchOk: false,
        attempts,
        error: search.error,
      };
    }

    const lookup = await read(
      "Offer lookup",
      () =>
        http("POST", `${baseUrl}${OFFER_LOOKUP_PATH}`, {
          headers: {
            ...authorization,
            "Content-Type": "application/json",
            // Amadeus documents this POST as a read and expects the override.
            "X-HTTP-Method-Override": "GET",
          },
          body: JSON.stringify({
            data: { type: "flight-offers-pricing", flightOffers: [search.value] },
          }),
        }),
      (data) => lookupLooksValid(data) || null,
    );
    const lookupOk = !("error" in lookup);
    const error = "error" in lookup ? lookup.error : undefined;
    log({
      provider: config.name,
      event: lookupOk ? "ok" : "offer_lookup_failed",
      ...(error && { error }),
    });
    return {
      provider: config.name,
      skipped: false,
      success: lookupOk,
      authenticated: true,
      searchOk: true,
      lookupOk,
      attempts,
      ...(error && { error }),
    };
  } catch (err) {
    const error = redactError(err instanceof Error ? err.message : String(err), secrets);
    log({ provider: config.name, event: "failed", error });
    return {
      provider: config.name,
      skipped: false,
      success: false,
      attempts,
      error,
    };
  }
}

export async function runProviderSandboxSmoke(
  providers: ProviderSandboxConfig[],
  http: SmokeHttpClient,
  log: (event: Record<string, unknown>) => void = () => undefined,
): Promise<{ success: boolean; results: ProviderSmokeResult[] }> {
  const results: ProviderSmokeResult[] = [];
  for (const provider of providers) {
    results.push(await smokeCheckProvider(provider, http, log));
  }
  return {
    success: results.every((result) => result.success),
    results,
  };
}

export function amadeusSandboxFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ProviderSandboxConfig {
  return {
    name: "amadeus",
    clientId: env.AMADEUS_CLIENT_ID,
    clientSecret: env.AMADEUS_CLIENT_SECRET,
    baseUrl: env.AMADEUS_BASE_URL || "https://test.api.amadeus.com",
  };
}

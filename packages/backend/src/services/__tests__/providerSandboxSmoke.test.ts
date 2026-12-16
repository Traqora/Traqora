import {
  HttpResponse,
  ProviderSandboxConfig,
  SmokeHttpClient,
  amadeusSandboxFromEnv,
  runProviderSandboxSmoke,
  smokeCheckProvider,
} from "../providerSandboxSmoke";

const configured: ProviderSandboxConfig = {
  name: "amadeus",
  clientId: "id-123",
  clientSecret: "secret-xyz",
  baseUrl: "https://test.api.amadeus.com",
};

describe("provider sandbox smoke (#916)", () => {
  it("skips providers without credentials", async () => {
    const http = jest.fn() as unknown as SmokeHttpClient;
    const result = await smokeCheckProvider(
      { name: "amadeus", baseUrl: "https://test.api.amadeus.com" },
      http,
    );

    expect(result.skipped).toBe(true);
    expect(result.success).toBe(true);
    expect(http).not.toHaveBeenCalled();
  });

  /** Sandbox double; `overrides` replaces the response of individual endpoints. */
  function sandbox(overrides: { search?: HttpResponse; lookup?: HttpResponse } = {}) {
    return jest.fn<Promise<HttpResponse>, Parameters<SmokeHttpClient>>(async (_method, url) => {
      if (url.endsWith("/oauth2/token")) {
        return { status: 200, data: { access_token: "tok_abc" } };
      }
      if (url.endsWith("/pricing")) {
        return (
          overrides.lookup ?? {
            status: 200,
            data: { data: { flightOffers: [{ id: "offer-1", price: { grandTotal: "199.00" } }] } },
          }
        );
      }
      return overrides.search ?? { status: 200, data: { data: [{ id: "offer-1", source: "GDS" }] } };
    });
  }

  it("authenticates, searches, then looks up the returned offer", async () => {
    const http = sandbox();

    const result = await smokeCheckProvider(configured, http);
    expect(result).toEqual({
      provider: "amadeus",
      skipped: false,
      success: true,
      authenticated: true,
      searchOk: true,
      lookupOk: true,
      attempts: 3,
    });
    expect(JSON.parse(http.mock.calls[2][2].body as string).data.flightOffers).toEqual([
      { id: "offer-1", source: "GDS" },
    ]);
  });

  it("only calls the token, search and pricing endpoints (#1047)", async () => {
    const http = sandbox();
    await smokeCheckProvider(configured, http);

    expect(http.mock.calls.map(([method, url]) => `${method} ${new URL(url).pathname}`)).toEqual([
      "POST /v1/security/oauth2/token",
      "GET /v2/shopping/flight-offers",
      "POST /v1/shopping/flight-offers/pricing",
    ]);
  });

  it("searches a future departure date", async () => {
    const http = sandbox();
    await smokeCheckProvider(configured, http);

    const date = new URL(http.mock.calls[1][1]).searchParams.get("departureDate") as string;
    expect(Date.parse(date)).toBeGreaterThan(Date.now());
  });

  it.each([
    "https://api.amadeus.com",
    "http://test.api.amadeus.com",
    "https://test.api.amadeus.com.example.com",
    "not a url",
  ])("sends nothing to the non-sandbox URL %s", async (baseUrl) => {
    const http = sandbox();
    const result = await smokeCheckProvider({ ...configured, baseUrl }, http);

    expect(result.success).toBe(false);
    expect(result.error).toContain("not a known supplier sandbox");
    expect(http).not.toHaveBeenCalled();
  });

  it("fails when the search has no offer to look up", async () => {
    const result = await smokeCheckProvider(
      configured,
      sandbox({ search: { status: 200, data: { data: [] } } }),
    );
    expect(result).toMatchObject({ success: false, searchOk: false, attempts: 3 });
    expect(result.error).toBe("Search returned no usable offer");
  });

  it.each([
    [{ status: 500, data: {} }, "Offer lookup failed with status 500"],
    [{ status: 200, data: { data: { flightOffers: [] } } }, "Offer lookup returned no usable offer"],
  ])("retries a failed offer lookup once, then fails", async (lookup, error) => {
    const result = await smokeCheckProvider(configured, sandbox({ lookup }));
    expect(result).toMatchObject({
      success: false,
      searchOk: true,
      lookupOk: false,
      attempts: 4,
      error,
    });
  });

  it("fails authentication without logging secrets", async () => {
    const events: Record<string, unknown>[] = [];
    const http: SmokeHttpClient = jest.fn(async () => ({
      status: 401,
      data: { error: "invalid_client" },
    }));

    const result = await smokeCheckProvider(configured, http, (event) => events.push(event));
    expect(result.success).toBe(false);
    expect(result.authenticated).toBe(false);
    expect(JSON.stringify(events)).not.toContain("secret-xyz");
    expect(JSON.stringify(events)).not.toContain("id-123");
  });

  it("retries a failed search once, then fails", async () => {
    const http: SmokeHttpClient = jest.fn(async (method) => {
      if (method === "POST") {
        return { status: 200, data: { access_token: "tok_abc" } };
      }
      throw new Error("upstream timeout secret-xyz");
    });

    const result = await smokeCheckProvider(configured, http);
    expect(result.success).toBe(false);
    expect(result.searchOk).toBe(false);
    expect(result.attempts).toBe(3);
    expect(result.error).toContain("[redacted]");
    expect(result.error).not.toContain("secret-xyz");
  });

  it("reports overall failure when any configured provider fails", async () => {
    const http: SmokeHttpClient = jest.fn(async () => ({ status: 500, data: {} }));
    const summary = await runProviderSandboxSmoke(
      [configured, { name: "sabre", baseUrl: "https://example.invalid" }],
      http,
    );
    expect(summary.success).toBe(false);
    expect(summary.results[1].skipped).toBe(true);
  });

  it("reads Amadeus sandbox settings from the environment", () => {
    const cfg = amadeusSandboxFromEnv({
      AMADEUS_CLIENT_ID: "from-env",
      AMADEUS_CLIENT_SECRET: "env-secret",
      AMADEUS_BASE_URL: "https://test.api.amadeus.com",
    } as NodeJS.ProcessEnv);
    expect(cfg.clientId).toBe("from-env");
    expect(cfg.name).toBe("amadeus");
  });
});

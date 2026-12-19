import type { Repository } from "typeorm";
import type { Flight as FlightEntity } from "../../db/entities/Flight";
import type { SupplierOffer } from "../../db/entities/SupplierOffer";
import type { Flight } from "../../types/flight";
import { SUPPLIER_OFFER_TTL_MS, SupplierOfferStore } from "../supplierOfferStore";

jest.mock("../../db/dataSource", () => ({ AppDataSource: { getRepository: jest.fn() } }));
jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const flight: Flight = {
  id: "amadeus-AA100-2026-11-15T10:00:00",
  from: "JFK",
  to: "LHR",
  date: "2026-11-15",
  departure_time: "2026-11-15T15:00:00.000Z",
  airline: "AA",
  stops: 0,
  duration: 420,
  price: 400.1,
  rating: 0,
  available_seats: 4,
  class: "economy",
  segments: [{ flightNumber: "100" } as NonNullable<Flight["segments"]>[number]],
};
const rawOffer = { id: "1", price: { currency: "USD" }, source: "GDS" };

const localFlight = (overrides: Partial<FlightEntity> = {}) =>
  ({
    fromAirport: "JFK",
    toAirport: "LHR",
    airlineCode: "AA",
    flightNumber: "AA100",
    departureTime: new Date("2026-11-15T15:00:00.000Z"),
    priceCents: 40010,
    ...overrides,
  }) as FlightEntity;

describe("SupplierOfferStore (#1050)", () => {
  let now: Date;
  let rows: Map<string, SupplierOffer>;
  let save: jest.Mock;
  let store: SupplierOfferStore;

  beforeEach(() => {
    now = new Date("2026-11-01T00:00:00.000Z");
    rows = new Map();
    save = jest.fn(async (offers: SupplierOffer[]) =>
      offers.map((offer) => {
        const row = { ...offer, id: `ref-${rows.size + 1}` } as SupplierOffer;
        rows.set(row.id, row);
        return row;
      }),
    );
    const repository = {
      create: (offer: unknown) => offer,
      save,
      findOne: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
    } as unknown as Repository<SupplierOffer>;
    store = new SupplierOfferStore(() => repository, () => now);
  });

  it("stores the identifier, price and untouched payload behind an opaque reference", async () => {
    const [saved] = await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);

    expect(saved).toMatchObject({ ...flight, offerRef: "ref-1" });
    expect(saved.offerExpiresAt).toBe(
      new Date(now.getTime() + SUPPLIER_OFFER_TTL_MS).toISOString(),
    );
    expect(saved.providerOfferId).toBe('1');
    expect(await store.requireActive("ref-1")).toMatchObject({
      provider: "amadeus",
      providerOfferId: "1",
      airlineCode: "AA",
      flightNumber: "100",
      priceCents: 40010,
      currency: "USD",
      rawOffer,
    });
  });

  it("gives repeated supplier ids separate references", async () => {
    const [first] = await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);
    const [second] = await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);
    expect(first.offerRef).not.toBe(second.offerRef);
  });

  it('canonicalizes provider, supplier id, and currency values', async () => {
    const [saved] = await store.saveAll(' Amadeus ', [{
      flight,
      offer: { ...rawOffer, id: ' 1 ', price: { currency: 'usd' } },
    }]);

    expect(saved.providerOfferId).toBe('1');
    await expect(store.requireActive(saved.offerRef!)).resolves.toMatchObject({
      provider: 'amadeus',
      providerOfferId: '1',
      currency: 'USD',
    });
  });

  it("gives no reference to an offer without a supplier id", async () => {
    const result = await store.saveAll("amadeus", [
      { flight, offer: { ...rawOffer, id: "" } },
      { flight, offer: rawOffer },
    ]);
    expect(result.map((f) => f.offerRef)).toEqual([undefined, "ref-1"]);
  });

  it('does not issue booking references for invalid normalized offers', async () => {
    const invalidOffers = [
      { flight, offer: { ...rawOffer, id: '   ' } },
      { flight, offer: { ...rawOffer, price: { currency: 'US' } } },
      { flight: { ...flight, price: Number.NaN }, offer: rawOffer },
      { flight: { ...flight, date: '2026-02-30' }, offer: rawOffer },
    ] as any;

    const result = await store.saveAll('amadeus', invalidOffers);

    expect(result).toHaveLength(invalidOffers.length);
    expect(result.every((item) => item.offerRef === undefined)).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("still returns flights when persistence fails", async () => {
    save.mockRejectedValue(new Error("db down"));
    expect(await store.saveAll("amadeus", [{ flight, offer: rawOffer }])).toEqual([flight]);
  });

  it("rejects unknown and expired references", async () => {
    await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);
    await expect(store.requireActive("ref-404")).rejects.toMatchObject({ statusCode: 404 });

    now = new Date(now.getTime() + SUPPLIER_OFFER_TTL_MS);
    await expect(store.requireActive("ref-1")).rejects.toMatchObject({
      statusCode: 409,
      code: "OFFER_EXPIRED",
    });
  });

  it.each(["AA100", "aa 0100", "100"])("matches local flight number %s", async (flightNumber) => {
    await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);
    await expect(
      store.requireForFlight("ref-1", localFlight({ flightNumber })),
    ).resolves.toMatchObject({ providerOfferId: "1" });
  });

  it.each<[string, Partial<FlightEntity>]>([
    ["origin", { fromAirport: "BOS" }],
    ["destination", { toAirport: "CDG" }],
    ["airline", { airlineCode: "BA", flightNumber: "BA100" }],
    ["flight number", { flightNumber: "AA101" }],
    ["departure", { departureTime: new Date("2026-11-16T15:00:00.000Z") }],
    ["price", { priceCents: 100 }],
  ])("rejects a reference whose %s differs from the flight", async (_field, overrides) => {
    await store.saveAll("amadeus", [{ flight, offer: rawOffer }]);
    await expect(store.requireForFlight("ref-1", localFlight(overrides))).rejects.toMatchObject({
      statusCode: 409,
    });
  });
});

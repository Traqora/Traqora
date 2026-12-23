import type { AmadeusFlightData } from "../../types/flightSync";
import type { FlightSearchCriteria } from "../../types/flight";
import { AmadeusFlightDataProvider } from "./amadeusFlightDataProvider";

jest.mock("../../db/dataSource", () => ({ AppDataSource: { getRepository: jest.fn() } }));
jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

interface OfferOptions {
  number?: string;
  total?: string;
  currency?: string;
  duration?: string;
  seats?: number;
  travelers?: number;
  connection?: boolean;
}

/** Shaped like a live Amadeus response: `carrierCode` and `operating.carrierCode`. */
function offer(id: string, o: OfferOptions = {}): AmadeusFlightData {
  const leg = (from: string, to: string, at: string, number: string) => ({
    departure: { iataCode: from, at },
    arrival: { iataCode: to, at: "2026-11-15T22:00:00" },
    carrierCode: "AA",
    number,
    aircraft: { code: "777" },
    operating: { carrierCode: "BA" },
  });
  return {
    id,
    numberOfBookableSeats: o.seats ?? 4,
    itineraries: [
      {
        duration: o.duration ?? "PT8H",
        segments: o.connection
          ? [
              leg("JFK", "BOS", "2026-11-15T10:00:00", o.number ?? "100"),
              leg("BOS", "LHR", "2026-11-15T14:00:00", "900"),
            ]
          : [leg("JFK", "LHR", "2026-11-15T10:00:00", o.number ?? "100")],
      },
    ],
    price: { grandTotal: o.total ?? "400.00", currency: o.currency ?? "USD" },
    validatingAirlineCodes: ["AA"],
    travelerPricings: Array.from({ length: o.travelers ?? 1 }, () => ({
      fareDetailsBySegment: [{ cabin: "BUSINESS", class: "J", fareBasis: "JFLEX" }],
    })),
  } as unknown as AmadeusFlightData;
}

const criteria: FlightSearchCriteria = {
  from: "JFK",
  to: "LHR",
  date: "2026-11-15",
  passengers: 1,
  travelClass: "business",
  sortBy: "price",
  pageSize: 10,
};

function setup(offers: AmadeusFlightData[]) {
  const saveAll = jest.fn(async (_provider: string, mapped: { flight: any }[]) =>
    mapped.map(({ flight }) => flight),
  );
  const provider = new AmadeusFlightDataProvider({ clientId: "id", clientSecret: "s" }, { saveAll });
  const searchFlights = jest.fn().mockResolvedValue(offers);
  (provider as unknown as { client: unknown }).client = { searchFlights };
  const search = (overrides: Partial<FlightSearchCriteria> = {}, limit = 10, offset = 0) =>
    provider.search({ ...criteria, ...overrides }, { limit, offset });
  return { search, searchFlights, saveAll };
}

describe("Amadeus search adapter (#1042)", () => {
  it("sends every supported criterion to the supplier", async () => {
    const { search, searchFlights } = setup([]);
    await search({
      from: "jfk",
      passengers: 2,
      stops: [0],
      priceMax: 900,
      airlines: ["aa", " BA "],
    });

    expect(searchFlights).toHaveBeenCalledWith({
      originLocationCode: "JFK",
      destinationLocationCode: "LHR",
      departureDate: "2026-11-15",
      adults: 2,
      max: 10,
      travelClass: "BUSINESS",
      nonStop: true,
      maxPrice: 900,
      includedAirlineCodes: "AA,BA",
      currencyCode: "USD",
      throwOnError: true,
    });
  });

  it("maps a live-shaped offer to the internal model", async () => {
    const { search } = setup([offer("1")]);
    expect(await search()).toEqual([
      expect.objectContaining({
        id: "amadeus-AA100-2026-11-15T10:00:00",
        departure_time: "2026-11-15T15:00:00.000Z",
        arrival_time: "2026-11-15T22:00:00.000Z",
        date: "2026-11-15",
        airline: "AA",
        operatingCarrier: "BA",
        class: "business",
        price: 400,
        providerOfferId: "1",
        segments: [expect.objectContaining({ from: "JFK", to: "LHR", fareBrand: "JFLEX" })],
      }),
    ]);
  });

  it("reports the price per traveler", async () => {
    const { search } = setup([offer("1", { total: "800.00", travelers: 2 })]);
    expect((await search({ passengers: 2 }))[0].price).toBe(400);
  });

  it("drops unusable offers", async () => {
    const { search } = setup([
      offer("eur", { number: "1", currency: "EUR" }),
      offer("free", { number: "2", total: "0" }),
      offer("nan", { number: "3", total: "n/a" }),
      offer("full", { number: "4", seats: 0 }),
      offer("ok", { number: "5" }),
    ]);
    expect((await search()).map((f) => f.providerOfferId)).toEqual(["ok"]);
  });

  it("applies the filters the supplier cannot, over the full result set", async () => {
    const { search, searchFlights } = setup([
      offer("cheap", { number: "1", total: "100" }),
      offer("long", { number: "2", duration: "PT20H" }),
      offer("direct", { number: "3" }),
      offer("match", { number: "4", connection: true }),
    ]);
    const flights = await search({ priceMin: 200, durationMax: 600, stops: [1, 2] });

    expect(flights.map((f) => f.providerOfferId)).toEqual(["match"]);
    expect(searchFlights).toHaveBeenCalledWith(
      expect.objectContaining({ max: 250, nonStop: undefined }),
    );
  });

  it("sorts and pages without repeating results", async () => {
    const { search } = setup([
      offer("a", { number: "1", duration: "PT9H" }),
      offer("b", { number: "2", duration: "PT7H" }),
      offer("c", { number: "3", duration: "PT8H" }),
    ]);
    const ids = async (offset: number) =>
      (await search({ sortBy: "duration" }, 2, offset)).map((f) => f.providerOfferId);
    expect(await ids(0)).toEqual(["b", "c"]);
    expect(await ids(2)).toEqual(["a"]);
  });

  it("sorts by price and duration deterministically while preserving supplier offer ids", async () => {
    const offers = [
      offer("provider-z", { number: "200", total: "300", duration: "PT8H" }),
      offer("provider-a", { number: "100", total: "200", duration: "PT7H" }),
      offer("provider-middle", { number: "150", total: "300", duration: "PT8H" }),
    ];
    const { search } = setup(offers);

    expect((await search({ sortBy: "price" })).map((flight) => flight.providerOfferId))
      .toEqual(["provider-a", "provider-middle", "provider-z"]);
    expect((await search({ sortBy: "price", sortOrder: "desc" })).map((flight) => flight.providerOfferId))
      .toEqual(["provider-middle", "provider-z", "provider-a"]);
    expect((await search({ sortBy: "duration" })).map((flight) => flight.providerOfferId))
      .toEqual(["provider-a", "provider-middle", "provider-z"]);
    expect((await search({ sortBy: "duration", sortOrder: "desc" })).map((flight) => flight.providerOfferId))
      .toEqual(["provider-middle", "provider-z", "provider-a"]);
  });

  it("keeps the cheapest fare of an itinerary but separates connections", async () => {
    const { search } = setup([
      offer("flex", { total: "700" }),
      offer("basic", { total: "300" }),
      offer("via-boston", { total: "350", connection: true }),
    ]);
    expect((await search()).map((f) => f.providerOfferId)).toEqual(["basic", "via-boston"]);
  });

  it("persists only the offers it returns, with their raw payload", async () => {
    const first = offer("a", { number: "1", total: "100" });
    const { search, saveAll } = setup([first, offer("b", { number: "2", total: "200" })]);
    await search({}, 1);

    expect(saveAll).toHaveBeenCalledTimes(1);
    expect(saveAll.mock.calls[0][1]).toEqual([
      { offer: first, flight: expect.objectContaining({ providerOfferId: "a" }) },
    ]);
  });

  it("rejects bad airports before calling the supplier", async () => {
    const { search, searchFlights } = setup([]);
    await expect(search({ from: "ZZZ" })).rejects.toThrow("Unknown airport code: ZZZ");
    await expect(search({ to: "L1" })).rejects.toThrow(/three-letter/);
    expect(searchFlights).not.toHaveBeenCalled();
  });

  it("does not widen the search when no airline filter is valid", async () => {
    const { search, searchFlights } = setup([offer("1")]);
    expect(await search({ airlines: ["not-a-code"] })).toEqual([]);
    expect(searchFlights).not.toHaveBeenCalled();
  });

  it("propagates supplier failures so failover can react", async () => {
    const { search, searchFlights } = setup([]);
    searchFlights.mockRejectedValue(new Error("supplier down"));
    await expect(search()).rejects.toThrow("supplier down");
  });
});

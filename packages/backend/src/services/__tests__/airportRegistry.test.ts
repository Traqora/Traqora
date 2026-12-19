import {
  AirportCodeError,
  airportLocalToInstant,
  findAirport,
  listAirports,
  normalizeAirportCode,
  requireAirport,
  searchAirports,
} from "../airports/airportRegistry";
import { airportTimeZone } from "../../utils/airportTimezones";

describe("canonical airport records (#1048)", () => {
  it("has complete, unique and valid records", () => {
    const airports = listAirports();
    expect(new Set(airports.map((a) => a.icao)).size).toBe(airports.length);

    for (const airport of airports) {
      expect(airport.code).toMatch(/^[A-Z]{3}$/);
      expect(airport.icao).toMatch(/^[A-Z]{4}$/);
      expect(airport.country).toMatch(/^[A-Z]{2}$/);
      expect(airport.name.trim()).not.toBe("");
      expect(airport.city.trim()).not.toBe("");
      expect(Math.abs(airport.latitude)).toBeLessThanOrEqual(90);
      expect(Math.abs(airport.longitude)).toBeLessThanOrEqual(180);
      // Throws RangeError for a zone the runtime does not know.
      expect(() => new Intl.DateTimeFormat("en", { timeZone: airport.timeZone })).not.toThrow();
    }
  });

  it("normalizes case and whitespace to one record", () => {
    expect(normalizeAirportCode(" lhr ")).toBe("LHR");
    expect(requireAirport(" lhr ")).toBe(requireAirport("LHR"));
    expect(requireAirport("LHR")).toMatchObject({
      city: "London",
      country: "GB",
      timeZone: "Europe/London",
    });
  });

  it.each(["", "  ", "JF", "JFKX", "J1K", "ÄBC", null, undefined, 123])(
    "rejects malformed code %p",
    (value) => {
      expect(() => requireAirport(value)).toThrow(AirportCodeError);
      expect(() => requireAirport(value)).toThrow(/three-letter/);
      expect(findAirport(value)).toBeUndefined();
    },
  );

  it("reports a well-formed unknown code separately", () => {
    try {
      requireAirport("zzz");
      throw new Error("expected a rejection");
    } catch (error) {
      expect(error).toMatchObject({
        reason: "UNKNOWN_AIRPORT_CODE",
        statusCode: 400,
        message: "Unknown airport code: ZZZ",
      });
    }
  });

  it("searches by code, city and accented name", () => {
    expect(searchAirports("lax")[0].code).toBe("LAX");
    expect(searchAirports("london").map((a) => a.code)).toEqual(["LGW", "LHR", "LTN", "STN"]);
    expect(searchAirports("malaga").map((a) => a.code)).toContain("AGP");
    expect(searchAirports("no such place")).toEqual([]);
    expect(searchAirports(" ")).toHaveLength(8);
  });

  it("converts airport-local times across daylight saving", () => {
    const jfk = requireAirport("JFK");
    const convert = (value: string) => airportLocalToInstant(value, jfk)?.toISOString();

    expect(convert("2026-07-01T10:00:00")).toBe("2026-07-01T14:00:00.000Z");
    expect(convert("2026-12-01T10:00:00")).toBe("2026-12-01T15:00:00.000Z");
    expect(convert("2026-03-08T03:30:00")).toBe("2026-03-08T07:30:00.000Z");
    expect(convert("2026-07-01T10:00:00+02:00")).toBe("2026-07-01T08:00:00.000Z");
    expect(airportLocalToInstant("not-a-date", jfk)).toBeNull();
    expect(airportLocalToInstant("2026-13-40T10:00:00", jfk)).toBeNull();
  });

  it("feeds the time zone helper, including retired airports", () => {
    expect(airportTimeZone("can")).toBe("Asia/Shanghai");
    expect(airportTimeZone("TXL")).toBe("Europe/Berlin");
    expect(airportTimeZone("ZZZ")).toBeUndefined();
  });
});

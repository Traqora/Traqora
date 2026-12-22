import { z } from "zod";
import { AirportCodeError, requireAirport } from "../../services/airports/airportRegistry";

/**
 * Canonical v1 flight-search request contract.
 *
 * One schema backs every one-way entry point — `GET /search` (query string),
 * `POST /search/one-way` and `POST /search/jobs` (JSON body) — so validation,
 * defaults and documented limits can never drift between them.
 */

/** Accepts only canonical airports and yields the upper-case IATA code (#1048). */
export const airportCodeSchema = z.string().transform((value, ctx) => {
  try {
    return requireAirport(value).code;
  } catch (error) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: error instanceof AirportCodeError ? error.message : "Invalid airport code",
    });
    return z.NEVER;
  }
});

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const searchShape = {
  from: airportCodeSchema.optional(),
  to: airportCodeSchema.optional(),
  origin: airportCodeSchema.optional(),
  destination: airportCodeSchema.optional(),
  date: isoDateSchema,
  passengers: z.coerce.number().int().min(1).max(9),
  class: z.enum(["economy", "premium_economy", "business", "first"]).default("economy"),
  price_min: z.coerce.number().int().nonnegative().optional(),
  price_max: z.coerce.number().int().nonnegative().optional(),
  duration_max: z.coerce.number().int().min(30).max(2000).optional(),
  sort: z
    .enum(["price", "duration", "departure_time", "rating"])
    .default("price"),
  sort_order: z.enum(["asc", "desc"]).optional(),
  cursor: z.string().optional(),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  currency: z.string().length(3).default("USD"),
  /** Trip shape. Only `one_way` is served by the one-way endpoints. */
  tripType: z.enum(["one_way", "round_trip", "multi_city"]).optional(),
  /** Round-trip return date — unsupported on one-way endpoints. */
  returnDate: isoDateSchema.optional(),
} as const;

/** Comma-separated stops for query strings. */
const queryStopsSchema = z
  .string()
  .optional()
  .transform((value: string | undefined) =>
    value
      ? value
          .split(",")
          .map((s) => parseInt(s.trim(), 10))
      : undefined,
  );

/** Comma-separated string or number array for JSON bodies. */
const bodyStopsSchema = z
  .union([z.string(), z.array(z.coerce.number())])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (Array.isArray(value)) return value;
    return value
      .split(",")
      .map((s) => parseInt(s.trim(), 10));
  });

/** Comma-separated airlines for query strings. */
const queryAirlinesSchema = z
  .string()
  .optional()
  .transform((value: string | undefined) =>
    value ? value.split(",").map((airline: string) => airline.trim()) : undefined,
  );

/** Comma-separated string or array for JSON bodies. */
const bodyAirlinesSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    const list = Array.isArray(value) ? value : value.split(",");
    return list.map((airline) => airline.trim()).filter(Boolean);
  });

type SearchQueryShape = {
  from?: string;
  to?: string;
  origin?: string;
  destination?: string;
  stops?: number[];
  [key: string]: unknown;
};

const refineSearchQuery = (query: SearchQueryShape, ctx: z.RefinementCtx) => {
  const hasFromTo = Boolean(query.from && query.to);
  const hasOriginDestination = Boolean(query.origin && query.destination);

  if (!hasFromTo && !hasOriginDestination) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide either from/to or origin/destination",
    });
  }

  // Stops must be whole numbers in the supported range; previously invalid
  // entries were silently dropped, which could widen the result set.
  query.stops?.forEach((stop, index) => {
    if (!Number.isInteger(stop) || stop < 0 || stop > 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stops", index],
        message: "Each stops value must be an integer between 0 and 2",
      });
    }
  });
};

export const flightSearchQuerySchema = z
  .object({
    ...searchShape,
    airlines: queryAirlinesSchema,
    stops: queryStopsSchema,
  })
  .superRefine(refineSearchQuery);

export type FlightSearchQuery = z.infer<typeof flightSearchQuerySchema>;

/** Body variant: identical fields, but airlines may also arrive as an array. */
export const flightSearchBodySchema = z
  .object({
    ...searchShape,
    airlines: bodyAirlinesSchema,
    stops: bodyStopsSchema,
  })
  .superRefine(refineSearchQuery);

export type FlightSearchBody = z.infer<typeof flightSearchBodySchema>;

const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Expected a valid calendar date");

/** Round-trip search validates and pages the two legs independently. */
export const flightRoundTripSearchBodySchema = z
  .object({
    ...searchShape,
    date: calendarDateSchema,
    returnDate: calendarDateSchema,
    tripType: z.literal("round_trip").optional(),
    cursor: z.never().optional(),
    outbound_cursor: z.string().optional(),
    inbound_cursor: z.string().optional(),
    airlines: bodyAirlinesSchema,
    stops: bodyStopsSchema,
  })
  .superRefine((query, ctx) => {
    refineSearchQuery(query, ctx);
    const origin = query.origin || query.from;
    const destination = query.destination || query.to;
    if (origin && destination && origin === destination) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destination"],
        message: "origin and destination must differ",
      });
    }
    if (
      query.from && query.to && query.origin && query.destination &&
      (query.from !== query.origin || query.to !== query.destination)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["origin"],
        message: "from/to and origin/destination must describe the same route",
      });
    }
    if (query.returnDate <= query.date) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["returnDate"],
        message: "returnDate must be later than date",
      });
    }
  });

export type FlightRoundTripSearchBody = z.infer<typeof flightRoundTripSearchBodySchema>;

// ---------------------------------------------------------------------------
// Unsupported-combination rejection
// ---------------------------------------------------------------------------

export const UNSUPPORTED_SEARCH_COMBINATION = "UNSUPPORTED_SEARCH_COMBINATION";

export class UnsupportedSearchCombinationError extends Error {
  readonly code = UNSUPPORTED_SEARCH_COMBINATION;
  readonly statusCode = 400;
  readonly violations: string[];
  readonly details: unknown;

  constructor(violations: string[]) {
    super(
      `Unsupported search combination: ${violations.join("; ")}`,
    );
    this.name = "UnsupportedSearchCombinationError";
    this.violations = violations;
    this.details = { violations };
  }
}

const AIRLINE_CODE_PATTERN = /^[A-Z0-9]{2}$/;

/**
 * Returns the list of reasons this request cannot be served, or an empty list.
 *
 * Rules are deliberately conservative: anything a provider cannot honour
 * end-to-end is rejected up front with a stable error code instead of being
 * silently ignored further down the stack.
 */
export const findUnsupportedSearchCombinations = (
  query: Pick<
    FlightSearchQuery,
    | "tripType"
    | "returnDate"
    | "stops"
    | "airlines"
    | "price_min"
    | "price_max"
  >,
): string[] => {
  const violations: string[] = [];

  // Trip shape: the one-way endpoints serve point-to-point searches only.
  if (query.tripType && query.tripType !== "one_way") {
    violations.push(
      `tripType '${query.tripType}' is not supported here; use the multi-city endpoint for multi-leg itineraries`,
    );
  }
  if (query.returnDate) {
    violations.push("returnDate requires a round-trip search, which is not supported");
  }

  // Filter sanity: values the schema could not fully validate.
  if (query.stops?.some((stop) => !Number.isInteger(stop) || stop < 0 || stop > 2)) {
    violations.push("stops must be a comma-separated list containing only 0, 1 or 2");
  }
  const badAirlines = (query.airlines ?? []).filter(
    (code) => !AIRLINE_CODE_PATTERN.test(String(code).trim().toUpperCase()),
  );
  if (badAirlines.length > 0) {
    violations.push(`invalid airline code(s): ${badAirlines.join(", ")}`);
  }

  // Price band sanity.
  if (
    query.price_min !== undefined &&
    query.price_max !== undefined &&
    query.price_min > query.price_max
  ) {
    violations.push("price_min must be less than or equal to price_max");
  }

  return violations;
};

/** Throws UnsupportedSearchCombinationError when violations exist. */
export const assertSupportedSearchCombinations = (
  query: Parameters<typeof findUnsupportedSearchCombinations>[0],
): void => {
  const violations = findUnsupportedSearchCombinations(query);
  if (violations.length > 0) {
    throw new UnsupportedSearchCombinationError(violations);
  }
};

/** Plain JSON-schema fragment for the OpenAPI document. */
export const flightSearchRequestJsonSchema = {
  type: "object",
  required: ["date", "passengers"],
  properties: {
    from: { type: "string", description: "Origin IATA code (or use origin)" },
    to: { type: "string", description: "Destination IATA code (or use destination)" },
    origin: { type: "string" },
    destination: { type: "string" },
    date: { type: "string", format: "date" },
    passengers: { type: "integer", minimum: 1, maximum: 9 },
    class: { type: "string", enum: ["economy", "premium_economy", "business", "first"] },
    price_min: { type: "integer", minimum: 0 },
    price_max: { type: "integer", minimum: 0 },
    airlines: {
      description: "Comma-separated IATA airline codes or an array of codes",
    },
    stops: {
      description: "Comma-separated stop counts (0, 1 or 2) or an array of integers",
    },
    duration_max: { type: "integer", minimum: 30, maximum: 2000 },
    sort: { type: "string", enum: ["price", "duration", "departure_time", "rating"] },
    sort_order: { type: "string", enum: ["asc", "desc"] },
    cursor: { type: "string" },
    page_size: { type: "integer", minimum: 1, maximum: 100 },
    currency: { type: "string", minLength: 3, maxLength: 3 },
    tripType: { type: "string", enum: ["one_way"], description: "Only one_way is supported" },
  },
} as const;

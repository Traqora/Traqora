import { NextFunction, Router, Request, Response } from "express";
import { asyncHandler } from "../../utils/errorHandler";
import { AppDataSource } from "../../db/dataSource";
import { Flight } from "../../db/entities/Flight";
import { z } from "zod";
import { FlightSearchService } from "../../services/flightSearchService";
import { CurrencyService } from "../../services/currencyService";
import { FareRulesService, FareClass } from "../../services/fareRulesService";
import { FlightProviderUnavailableError } from "../../services/failoverFlightDataProvider";
import { SupplierError } from "../../services/supplier/supplierErrors";
import { clientDisconnectSignal } from "../../utils/clientDisconnect";
import { BadRequestError } from "../../utils/errors";
import { invalidateFlightSearchCacheForFlight } from "../../services/cache";
import { requireAuth } from "../../middleware/authMiddleware";
import { SearchHistoryEntry } from "../../db/entities/SearchHistoryEntry";
import { SavedSearch } from "../../db/entities/SavedSearch";
import {
  FlexibleSearchService,
  MAX_SEGMENTS,
  createFlexibleSearchService,
} from "../../services/multi-city-search";
import {
  buildSearchDataExport,
  clearSavedSearches,
  clearSearchHistory,
  createSavedSearch,
  deleteSavedSearch,
  deleteSearchHistoryEntry,
  recordSearchHistory,
  updateSavedSearch,
  SavedSearchLimitReachedError,
  SearchMemoryRepositories,
} from "../../services/searchMemoryService";

const searchQuerySchema = z
  .object({
    from: z.string().min(3).max(3).optional(),
    to: z.string().min(3).max(3).optional(),
    origin: z.string().min(3).max(3).optional(),
    destination: z.string().min(3).max(3).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    passengers: z.coerce.number().int().min(1).max(9),
    class: z.enum(["economy", "premium_economy", "business", "first"]).default("economy"),
    price_min: z.coerce.number().int().nonnegative().optional(),
    price_max: z.coerce.number().int().nonnegative().optional(),
    airlines: z
      .string()
      .optional()
      .transform((value: string | undefined) =>
        value
          ? value.split(",").map((airline: string) => airline.trim())
          : undefined,
      ),
    stops: z
      .string()
      .optional()
      .transform((value: string | undefined) =>
        value
          ? value
              .split(",")
              .map((s) => parseInt(s.trim(), 10))
              .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 2)
          : undefined,
      ),
    duration_max: z.coerce.number().int().min(30).max(2000).optional(),
    sort: z
      .enum(["price", "duration", "departure_time", "rating"])
      .default("price"),
    sort_order: z.enum(["asc", "desc"]).optional(),
    cursor: z.string().optional(),
    page_size: z.coerce.number().int().min(1).max(100).default(20),
    currency: z.string().length(3).default("USD"),
  })
  .superRefine((query, ctx) => {
    const hasFromTo = Boolean(query.from && query.to);
    const hasOriginDestination = Boolean(query.origin && query.destination);

    if (!hasFromTo && !hasOriginDestination) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either from/to or origin/destination",
      });
    }
  });

const convertSchema = z.object({
  amount: z.coerce.number().positive(),
  from: z.string().length(3),
  to: z.string().length(3),
});

const segmentSchema = z.object({
  origin: z.string().length(3),
  destination: z.string().length(3),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  passengers: z.coerce.number().int().min(1).max(9),
  travelClass: z
    .enum(["economy", "premium_economy", "business", "first"])
    .optional(),
});

const multiCitySchema = z.object({
  segments: z.array(segmentSchema).min(2).max(MAX_SEGMENTS),
  passengers: z.coerce.number().int().min(1).max(9),
  sortBy: z.enum(["total_price", "total_duration"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

const searchMemoryPayloadSchema = z.object({
  from: z.string().trim().length(3).transform((value) => value.toUpperCase()),
  to: z.string().trim().length(3).transform((value) => value.toUpperCase()),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  passengers: z.coerce.number().int().min(1).max(9),
  class: z.enum(["economy", "premium_economy", "business", "first"]).default("economy"),
});

const savedSearchSchema = searchMemoryPayloadSchema.extend({
  name: z.string().trim().max(80).optional().or(z.literal("")),
});

const HISTORY_LIMIT = 10;

/** Supplier failures keep their documented code and status; anything else is a bad request. */
const toSearchError = (error: any, fallback: string): Error => {
  if (error instanceof FlightProviderUnavailableError) return error.supplierError;
  if (error instanceof SupplierError) return error;
  return new BadRequestError(error.message || fallback);
};

export const createFlightRoutes = (
  flightSearchService: FlightSearchService,
  searchRateLimitMiddleware?: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  flexibleSearchService: FlexibleSearchService = createFlexibleSearchService(flightSearchService),
) => {
  const router = Router();
  const currencyService = CurrencyService.getInstance();
  const ensureAuthenticatedUser = (req: Request) => {
    const walletAddress = req.user?.walletAddress;
    if (!walletAddress) {
      throw new BadRequestError("Authenticated user is required");
    }
    return walletAddress;
  };

  const getMemoryRepos = (): SearchMemoryRepositories => ({
    history: AppDataSource.getRepository(SearchHistoryEntry),
    savedSearches: AppDataSource.getRepository(SavedSearch),
  });

  if (searchRateLimitMiddleware) {
    // Wrapped in asyncHandler (#550): searchRateLimitMiddleware is now
    // SEARCH_LIMITS-driven and async (see rate-limit-tiers.ts), and a
    // rejected promise must reach next(err) rather than become an
    // unhandled rejection — the same reasoning as bookings.ts's
    // equivalent wiring.
    router.use("/search", asyncHandler(searchRateLimitMiddleware));
  }

  router.get("/airports", asyncHandler(async (req, res) => {
    const q = (req.query.q as string || "").toLowerCase();
    const allAirports = [
      { code: "JFK", city: "New York", name: "John F. Kennedy International" },
      { code: "LAX", city: "Los Angeles", name: "Los Angeles International" },
      { code: "ORD", city: "Chicago", name: "O'Hare International" },
      { code: "MIA", city: "Miami", name: "Miami International" },
      { code: "SFO", city: "San Francisco", name: "San Francisco International" },
      { code: "LAS", city: "Las Vegas", name: "McCarran International" },
      { code: "SEA", city: "Seattle", name: "Seattle-Tacoma International" },
      { code: "DEN", city: "Denver", name: "Denver International" },
      { code: "LHR", city: "London", name: "Heathrow Airport" },
      { code: "CDG", city: "Paris", name: "Charles de Gaulle" },
      { code: "FRA", city: "Frankfurt", name: "Frankfurt Airport" },
      { code: "HND", city: "Tokyo", name: "Haneda Airport" },
      { code: "DXB", city: "Dubai", name: "Dubai International" },
      { code: "SYD", city: "Sydney", name: "Sydney Airport" },
      { code: "YYZ", city: "Toronto", name: "Toronto Pearson" },
    ];
    if (!q) {
      return res.json({ success: true, data: allAirports.slice(0, 8) });
    }
    const filtered = allAirports.filter(a => 
      a.code.toLowerCase().includes(q) || 
      a.city.toLowerCase().includes(q) || 
      a.name.toLowerCase().includes(q)
    );
    res.json({ success: true, data: filtered });
  }));

  router.get("/search", asyncHandler(async (req, res) => {
    const parsed = searchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Invalid search query parameters", parsed.error.flatten());
    }

    const q = parsed.data;
    if (
      q.price_min !== undefined &&
      q.price_max !== undefined &&
      q.price_min > q.price_max
    ) {
      throw new BadRequestError("price_min must be less than or equal to price_max");
    }

    const targetCurrency = q.currency.toUpperCase();

    const signal = clientDisconnectSignal(res);

    try {
      const result = await flightSearchService.searchFlights({
        from: (q.origin || q.from || "").toUpperCase(),
        to: (q.destination || q.to || "").toUpperCase(),
        date: q.date,
        passengers: q.passengers,
        travelClass: q.class,
        priceMin: q.price_min,
        priceMax: q.price_max,
        airlines: q.airlines,
        stops: q.stops,
        durationMax: q.duration_max,
        sortBy: q.sort,
        sortOrder: q.sort_order,
        cursor: q.cursor,
        pageSize: q.page_size,
      }, { signal });

      if (targetCurrency !== "USD") {
        const convertedData = await Promise.all(
          result.data.map(async (flight) => {
            const usdPrice = flight.pricing.usd;
            const xlmPrice = flight.pricing.xlm;
            try {
              const conversion = await currencyService.convert(usdPrice, "USD", targetCurrency);
              return {
                ...flight,
                price: conversion.total,
                pricing: {
                  ...flight.pricing,
                  [targetCurrency.toLowerCase()]: conversion.total,
                  usd: usdPrice,
                  xlm: xlmPrice,
                },
                currency: targetCurrency,
              };
            } catch {
              return flight;
            }
          }),
        );
        return res.status(200).json({ ...result, data: convertedData });
      }

      return res.status(200).json(result);
    } catch (error: any) {
      // Nobody is left to answer.
      if (signal.aborted) return;
      throw toSearchError(error, "Invalid request");
    }
  }));

  router.post(
    "/multi-city",
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = multiCitySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError("Invalid multi-city search parameters", parsed.error.flatten());
      }

      const { segments, passengers, sortBy, sortOrder } = parsed.data;

      const signal = clientDisconnectSignal(res);

      try {
        const itinerary = await flexibleSearchService.searchMultiCity({
          segments: segments.map((s) => ({
            origin: s.origin.toUpperCase(),
            destination: s.destination.toUpperCase(),
            date: s.date,
            passengers: s.passengers,
            travelClass: s.travelClass,
          })),
          passengers,
          sortBy,
          sortOrder,
        }, { signal });

        return res.status(200).json({ success: true, data: itinerary });
      } catch (error: any) {
        if (signal.aborted) return;
        throw toSearchError(error, "Invalid multi-city request");
      }
    }),
  );

  router.get(
    "/search/history",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const historyRepo = AppDataSource.getRepository(SearchHistoryEntry);
      const history = await historyRepo.find({
        where: { userId: walletAddress },
        order: { createdAt: "DESC" },
        take: HISTORY_LIMIT,
      });
      res.json({ success: true, data: history });
    }),
  );

  router.post(
    "/search/history",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const parsed = searchMemoryPayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError("Validation error", parsed.error.flatten());
      }

      const { entry } = await recordSearchHistory(getMemoryRepos(), walletAddress, parsed.data);
      res.status(201).json({ success: true, data: entry });
    }),
  );

  router.delete(
    "/search/history/:id",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const removed = await deleteSearchHistoryEntry(getMemoryRepos(), walletAddress, req.params.id);
      if (!removed) {
        return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Search history entry not found" } });
      }
      return res.status(204).send();
    }),
  );

  router.delete(
    "/search/history",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const deletedCount = await clearSearchHistory(getMemoryRepos(), walletAddress);
      return res.json({ success: true, data: { deletedCount } });
    }),
  );

  router.get(
    "/search/history/export",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const payload = await buildSearchDataExport(getMemoryRepos(), walletAddress);
      res.setHeader("Content-Disposition", 'attachment; filename="traqora-search-data.json"');
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.send(JSON.stringify(payload, null, 2));
    }),
  );

  router.get(
    "/saved-searches",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const savedSearchRepo = AppDataSource.getRepository(SavedSearch);
      const savedSearches = await savedSearchRepo.find({
        where: { userId: walletAddress },
        order: { updatedAt: "DESC" },
      });
      res.json({ success: true, data: savedSearches });
    }),
  );

  router.post(
    "/saved-searches",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const parsed = savedSearchSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError("Validation error", parsed.error.flatten());
      }

      try {
        const saved = await createSavedSearch(getMemoryRepos(), walletAddress, parsed.data);
        res.status(201).json({ success: true, data: saved });
      } catch (error: unknown) {
        if (error instanceof SavedSearchLimitReachedError) {
          throw new BadRequestError(error.message);
        }
        throw error;
      }
    }),
  );

  router.put(
    "/saved-searches/:id",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const parsed = savedSearchSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError("Validation error", parsed.error.flatten());
      }

      const updated = await updateSavedSearch(getMemoryRepos(), walletAddress, req.params.id, parsed.data);
      if (!updated) {
        return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Saved search not found" } });
      }
      return res.json({ success: true, data: updated });
    }),
  );

  router.delete(
    "/saved-searches/:id",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const removed = await deleteSavedSearch(getMemoryRepos(), walletAddress, req.params.id);
      if (!removed) {
        return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Saved search not found" } });
      }
      return res.status(204).send();
    }),
  );

  router.delete(
    "/saved-searches",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const walletAddress = ensureAuthenticatedUser(req);
      const deletedCount = await clearSavedSearches(getMemoryRepos(), walletAddress);
      return res.json({ success: true, data: { deletedCount } });
    }),
  );

  router.get(
    "/price-trend",
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = z
        .object({
          from: z.string().min(3).max(3),
          to: z.string().min(3).max(3),
          days: z.coerce.number().int().min(2).max(60).default(14),
        })
        .safeParse(req.query);

      if (!parsed.success) {
        throw new BadRequestError("Invalid price trend query parameters", parsed.error.flatten());
      }

      const { from, to, days } = parsed.data;
      const trend = buildMockPriceTrend(from.toUpperCase(), to.toUpperCase(), days);
      res.json({ success: true, data: trend });
    }),
  );

  router.get(
    "/",
    asyncHandler(async (_req: Request, res: Response) => {
      const repo = AppDataSource.getRepository(Flight);
      const flights = await repo.find({ order: { departureTime: "ASC" } });
      res.json({ success: true, data: flights, total: flights.length });
    }),
  );

  router.post(
    "/",
    asyncHandler(async (req: Request, res: Response) => {
      const repo = AppDataSource.getRepository(Flight);
      const flight = repo.create(req.body);
      const saved = await repo.save(flight);
      // A newly created flight is immediately searchable.
      await invalidateFlightSearchCacheForFlight(saved);
      res.status(201).json({ success: true, data: saved });
    }),
  );

  router.post("/convert", asyncHandler(async (req, res) => {
    const parsed = convertSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Invalid conversion parameters", parsed.error.flatten());
    }

    const { amount, from, to } = parsed.data;

    if (!CurrencyService.SUPPORTED_CURRENCIES.includes(from.toUpperCase() as any)) {
      throw new BadRequestError(`Unsupported currency: ${from}`);
    }
    if (!CurrencyService.SUPPORTED_CURRENCIES.includes(to.toUpperCase() as any)) {
      throw new BadRequestError(`Unsupported currency: ${to}`);
    }

    const result = await currencyService.convert(amount, from, to);
    res.json({ success: true, data: result });
  }));

  router.get("/convert", asyncHandler(async (req, res) => {
    const parsed = convertSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Invalid conversion parameters", parsed.error.flatten());
    }

    const { amount, from, to } = parsed.data;

    if (!CurrencyService.SUPPORTED_CURRENCIES.includes(from.toUpperCase() as any)) {
      throw new BadRequestError(`Unsupported currency: ${from}`);
    }
    if (!CurrencyService.SUPPORTED_CURRENCIES.includes(to.toUpperCase() as any)) {
      throw new BadRequestError(`Unsupported currency: ${to}`);
    }

    const result = await currencyService.convert(amount, from, to);
    res.json({ success: true, data: result });
  }));

  router.get("/currencies", asyncHandler(async (_req, res) => {
    const currencies = currencyService.getSupportedCurrencies().map((code) => ({
      code,
      ...CurrencyService.CURRENCY_CONFIG[code],
    }));
    res.json({ success: true, data: currencies });
  }));

  router.get("/currencies/rates", asyncHandler(async (req, res) => {
    const base = (req.query.base as string || "USD").toUpperCase();
    if (!CurrencyService.SUPPORTED_CURRENCIES.includes(base as any)) {
      throw new BadRequestError(`Unsupported base currency: ${base}`);
    }
    const rates = await currencyService.getRates(base);
    res.json({ success: true, data: { base, rates, timestamp: new Date() } });
  }));

  router.get("/fare-rules", asyncHandler(async (req, res) => {
    const schema = z.object({
      airline: z.string().min(2).max(3),
      class: z.enum(["economy", "premium_economy", "business", "first"]).optional(),
    });
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const fareService = new FareRulesService();
    const mockFlight = new Flight();
    mockFlight.airlineCode = parsed.data.airline.toUpperCase();
    mockFlight.rawData = { fareClass: parsed.data.class || 'economy' };

    const rules = fareService.getApplicableFareRules(mockFlight, parsed.data.class as FareClass);
    res.json({ success: true, data: rules });
  }));

  return router;
};

interface PriceTrendPoint {
  date: string;
  price: number;
}

interface PriceTrend {
  from: string;
  to: string;
  points: PriceTrendPoint[];
  currentPrice: number;
  changePercent: number;
}

/**
 * Deterministic pseudo-random price history for a route, since no historical
 * price-data pipeline exists yet. Seeded from the route pair so repeated
 * requests for the same route are stable.
 */
function buildMockPriceTrend(from: string, to: string, days: number): PriceTrend {
  const seed = `${from}-${to}`.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const basePrice = 150 + (seed % 350);

  let rngState = seed;
  const next = () => {
    rngState = (rngState * 1103515245 + 12345) & 0x7fffffff;
    return rngState / 0x7fffffff;
  };

  const points: PriceTrendPoint[] = [];
  let price = basePrice;
  const today = new Date();

  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);
    const drift = (next() - 0.5) * 30;
    price = Math.max(60, Math.round(price + drift));
    points.push({ date: date.toISOString().split("T")[0], price });
  }

  const currentPrice = points[points.length - 1].price;
  const firstPrice = points[0].price;
  const changePercent = Math.round(((currentPrice - firstPrice) / firstPrice) * 1000) / 10;

  return { from, to, points, currentPrice, changePercent };
}

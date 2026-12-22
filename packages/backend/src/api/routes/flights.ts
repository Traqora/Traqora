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
import { BadRequestError, NotFoundError, TooManyRequestsError } from "../../utils/errors";
import { convertFlightSearchResultCurrency } from "../../services/flightSearchCurrency";
import {
  SearchJobLimitError,
  SearchJobRequest,
  SearchJobService,
} from "../../services/searchJobService";
import { searchAirports } from "../../services/airports/airportRegistry";
import {
  FlightSearchBody,
  FlightRoundTripSearchBody,
  FlightSearchQuery,
  airportCodeSchema,
  assertSupportedSearchCombinations,
  flightSearchBodySchema,
  flightRoundTripSearchBodySchema,
  flightSearchQuerySchema,
} from "../schemas/flightSearch";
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

const convertSchema = z.object({
  amount: z.coerce.number().positive(),
  from: z.string().length(3),
  to: z.string().length(3),
});

const segmentSchema = z.object({
  origin: airportCodeSchema,
  destination: airportCodeSchema,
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
  /** Explicit trip-shape marker; anything but multi_city is rejected. */
  tripType: z.literal("multi_city").optional(),
  /** Round-trip fields have no meaning for a multi-city itinerary. */
  returnDate: z.never().optional(),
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

type ParsedSearchQuery = FlightSearchQuery | FlightSearchBody;

/** Maps the validated query/body shape onto the service's search criteria. */
const toSearchRequest = (q: ParsedSearchQuery): SearchJobRequest => ({
  from: q.origin || q.from || "",
  to: q.destination || q.to || "",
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
  currency: q.currency,
});

/** Rejects requests no provider can serve, with a stable error code. */
const assertSearchCombinations = (q: ParsedSearchQuery) => {
  assertSupportedSearchCombinations(q);
};

export const createFlightRoutes = (
  flightSearchService: FlightSearchService,
  searchRateLimitMiddleware?: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  flexibleSearchService: FlexibleSearchService = createFlexibleSearchService(flightSearchService),
  searchJobService?: SearchJobService,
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
    const q = typeof req.query.q === "string" ? req.query.q : "";
    res.json({ success: true, data: searchAirports(q) });
  }));

  /** Shared executor for the synchronous one-way search endpoints. */
  const executeOneWaySearch = async (q: ParsedSearchQuery, res: Response) => {
    assertSearchCombinations(q);

    const signal = clientDisconnectSignal(res);
    const { currency: _currency, ...criteria } = toSearchRequest(q);

    try {
      const result = await flightSearchService.searchFlights(criteria, { signal });
      const converted = await convertFlightSearchResultCurrency(result, q.currency);
      return res.status(200).json(converted);
    } catch (error: any) {
      // Nobody is left to answer.
      if (signal.aborted) return;
      throw toSearchError(error, "Invalid request");
    }
  };

  const executeRoundTripSearch = async (q: FlightRoundTripSearchBody, res: Response) => {
    assertSupportedSearchCombinations({
      tripType: "one_way",
      stops: q.stops,
      airlines: q.airlines,
      price_min: q.price_min,
      price_max: q.price_max,
    });

    const signal = clientDisconnectSignal(res);
    const { currency: _currency, ...baseCriteria } = toSearchRequest(q as FlightSearchBody);
    const origin = q.origin || q.from || "";
    const destination = q.destination || q.to || "";

    try {
      const [outbound, inbound] = await Promise.all([
        flightSearchService.searchFlights(
          {
            ...baseCriteria,
            from: origin,
            to: destination,
            date: q.date,
            cursor: q.outbound_cursor,
          },
          { signal },
        ),
        flightSearchService.searchFlights(
          {
            ...baseCriteria,
            from: destination,
            to: origin,
            date: q.returnDate,
            cursor: q.inbound_cursor,
          },
          { signal },
        ),
      ]);

      if (signal.aborted) return;
      const [outboundConverted, inboundConverted] = await Promise.all([
        convertFlightSearchResultCurrency(outbound, q.currency),
        convertFlightSearchResultCurrency(inbound, q.currency),
      ]);
      return res.status(200).json({
        outbound: outboundConverted,
        inbound: inboundConverted,
      });
    } catch (error: any) {
      if (signal.aborted) return;
      throw toSearchError(error, "Invalid round-trip search request");
    }
  };

  router.get("/search", asyncHandler(async (req, res) => {
    const parsed = flightSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Invalid search query parameters", parsed.error.flatten());
    }

    return executeOneWaySearch(parsed.data, res);
  }));

  // Dedicated one-way search endpoint: same contract as GET /search but takes
  // the criteria as a JSON body, which suits clients that build complex
  // queries programmatically.
  router.post("/search/one-way", asyncHandler(async (req, res) => {
    const parsed = flightSearchBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Invalid one-way search parameters", parsed.error.flatten());
    }

    return executeOneWaySearch(parsed.data, res);
  }));

  router.post("/search/round-trip", asyncHandler(async (req, res) => {
    const parsed = flightRoundTripSearchBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Invalid round-trip search parameters", parsed.error.flatten());
    }

    return executeRoundTripSearch(parsed.data, res);
  }));

  if (searchJobService) {
    const jobOwnerKey = (req: Request): string =>
      (req.user as { id?: string } | undefined)?.id ??
      req.user?.walletAddress ??
      req.ip ??
      "unknown";

    const parseJobRequest = (body: unknown): SearchJobRequest => {
      const parsed = flightSearchBodySchema.safeParse(body ?? {});
      if (!parsed.success) {
        throw new BadRequestError("Invalid search job parameters", parsed.error.flatten());
      }
      assertSearchCombinations(parsed.data);
      return toSearchRequest(parsed.data);
    };

    router.post(
      "/search/jobs",
      asyncHandler(async (req: Request, res: Response) => {
        const request = parseJobRequest(req.body);
        try {
          const job = searchJobService.startJob(request, jobOwnerKey(req));
          return res.status(202).json({ success: true, data: job });
        } catch (error) {
          if (error instanceof SearchJobLimitError) {
            throw new TooManyRequestsError(error.message);
          }
          throw error;
        }
      }),
    );

    router.get(
      "/search/jobs/:id",
      asyncHandler(async (req: Request, res: Response) => {
        const job = searchJobService.getJob(req.params.id, jobOwnerKey(req));
        if (!job) {
          throw new NotFoundError("Search job not found");
        }
        return res.json({ success: true, data: job });
      }),
    );

    // Server-Sent Events stream of job progress. Events are replayed from the
    // job's buffer so a client that connects late still sees the full history;
    // the stream closes after the terminal event.
    router.get(
      "/search/jobs/:id/events",
      asyncHandler(async (req: Request, res: Response) => {
        const ownerKey = jobOwnerKey(req);
        const jobId = req.params.id;
        if (!searchJobService.getJob(jobId, ownerKey)) {
          throw new NotFoundError("Search job not found");
        }

        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders?.();

        let lastSeq = 0;
        let finished = false;

        const finish = () => {
          if (finished) return;
          finished = true;
          clearInterval(pollTimer);
          clearInterval(heartbeatTimer);
          res.end();
        };

        const sendEvent = (event: {
          seq: number;
          type: string;
          status?: string;
          stage?: string;
          progress?: number;
          message?: string;
          at: string;
        }) => {
          res.write(`id: ${event.seq}\n`);
          res.write(`event: ${event.type}\n`);
          res.write(`data: ${JSON.stringify(event)}\n\n`);
          if (
            event.type === "result" ||
            event.type === "error" ||
            event.status === "cancelled" ||
            event.status === "failed" ||
            event.status === "completed"
          ) {
            // Let the terminal frame flush before closing.
            setTimeout(finish, 50);
          }
        };

        const pollTimer = setInterval(() => {
          const current = searchJobService.getJob(jobId, ownerKey);
          if (!current) {
            finish();
            return;
          }
          for (const event of current.events) {
            if (event.seq > lastSeq) {
              lastSeq = event.seq;
              sendEvent(event);
            }
          }
        }, 200);

        const heartbeatTimer = setInterval(() => {
          res.write(": heartbeat\n\n");
        }, 15_000);

        req.on("close", finish);
      }),
    );

    router.post(
      "/search/jobs/:id/cancel",
      asyncHandler(async (req: Request, res: Response) => {
        const job = searchJobService.cancelJob(req.params.id, jobOwnerKey(req));
        if (!job) {
          throw new NotFoundError("Search job not found");
        }
        return res.json({ success: true, data: job });
      }),
    );
  }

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
            origin: s.origin,
            destination: s.destination,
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

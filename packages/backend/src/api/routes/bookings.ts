import { getBookingForRequester } from "../../middleware/bookingAccess";
import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth } from "../../middleware/authMiddleware";
import { asyncHandler } from "../../utils/errorHandler";
import { AppDataSource } from "../../db/dataSource";
import { Booking } from "../../db/entities/Booking";
import { Passenger } from "../../db/entities/Passenger";
import { IdempotencyKey } from "../../db/entities/IdempotencyKey";
import {
  getOrCreateIdempotencyKey,
  hashObject,
} from "../../services/idempotency";
import { BookingOrchestrationService } from "../../services/bookingOrchestrationService";
import { getStripe, stripeWebhookSecret } from "../../services/stripe";
import { submitSignedSorobanXdr } from "../../services/soroban";
import { confirmBookingTx } from "../../services/bookingConfirmRetry";
import { withRetries } from "../../services/retry";
import { getWebSocketServer } from "../../websockets/server";
import { logger } from "../../utils/logger";
import { baggageService, RESTRICTION_NOTES } from "../../services/baggageService";
import {
  specialAssistanceService,
  mapPassengerToRequest,
} from "../../services/specialAssistanceService";
import type { SpecialAssistanceRequest } from "../../types/specialAssistance";
import { AppError } from "../../services/ErrorHandlingService";
import { bookingRateLimit, excludingPaths } from "../../middleware/rate-limit-tiers";
import { supplierOfferStore } from "../../services/supplierOfferStore";

const router = Router();

router.param('id', (req, _res, next, bookingId) => {
  getBookingForRequester(bookingId, req, [])
    .then(() => next())
    .catch(next);
});

// Per-tier booking rate limiting (#550), applied to every route on this
// router except the Stripe webhook — see excludingPaths's doc comment.
// Wrapped in asyncHandler (the project's existing pattern) so a rejected
// promise inside the rate limiter — e.g. a Redis error surfacing through
// rate-limiter-flexible — reaches Express's error handler via next(err)
// instead of becoming an unhandled rejection.
router.use(asyncHandler(excludingPaths(bookingRateLimit, ["/webhook/stripe"])));

// IATA name format: letters, spaces, hyphens, and apostrophes only
const iatanameRegex = /^[A-Za-z\s'\-]+$/;
const nameField = (label: string) =>
  z
    .string()
    .min(1, `${label} is required`)
    .max(100, `${label} must be 100 characters or fewer`)
    .trim()
    .regex(iatanameRegex, `${label} may only contain letters, spaces, hyphens, and apostrophes`);

const passengerSchema = z.object({
  email: z.string().email(),
  firstName: nameField("First name"),
  lastName: nameField("Last name"),
  middleName: z.string().optional(),
  title: z.string().optional(),
  suffix: z.string().optional(),
  dateOfBirth: z.string().optional(),
  nationality: z.string().optional(),
  phone: z.string().min(4).optional(),
  sorobanAddress: z.string().min(1),
});

const passengerUpdateSchema = z.object({
  email: z.string().email().optional(),
  firstName: nameField("First name").optional(),
  lastName: nameField("Last name").optional(),
  middleName: z.string().optional(),
  title: z.string().optional(),
  suffix: z.string().optional(),
  dateOfBirth: z.string().optional(),
  nationality: z.string().optional(),
  phone: z.string().min(4).optional(),
  sorobanAddress: z.string().min(1).optional(),
});

const nameCorrectionSchema = z.object({
  correctedName: z.object({
    title: z.string().optional(),
    firstName: nameField("First name"),
    middleName: z.string().optional(),
    lastName: nameField("Last name"),
    suffix: z.string().optional(),
  }),
  reason: z.string().min(10),
});

const documentVerificationSchema = z.object({
  documentType: z.enum(['passport', 'national_id', 'drivers_license', 'visa', 'residence_permit', 'other']),
  documentNumber: z.string().min(1),
});

const correctionApprovalSchema = z.object({
  reviewedBy: z.string().min(1),
});

const correctionRejectionSchema = z.object({
  reason: z.string().min(5),
});

const createBookingSchema = z.object({
  flightId: z.string().uuid(),
  passenger: passengerSchema,
  // Offer identifiers and prices are never accepted from the client (#1050).
  offerRef: z.string().uuid().optional(),
  // Traveler's explicit acceptance of a repriced total (#917).
  repriceAccepted: z.boolean().optional(),
});

const createValidatedOfferBookingSchema = z.object({
  flightId: z.string().uuid(),
  passenger: passengerSchema,
  offerRef: z.string().uuid(),
  repriceAccepted: z.boolean().optional(),
});

import { BadRequestError, NotFoundError, ConflictError, InternalServerError, UnauthorizedError } from "../../utils/errors";

export const FORBIDDEN_CLIENT_TOTAL_FIELDS = [
  "amountCents",
  "priceCents",
  "totalCents",
  "price",
  "total",
  "amount",
  "subtotal",
  "discountCents",
] as const;

/**
 * Reject request payloads that attempt to supply client-controlled payment totals (#1082).
 */
export function assertNoClientPaymentTotal(body: unknown): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return;
  }
  const record = body as Record<string, unknown>;
  const present = FORBIDDEN_CLIENT_TOTAL_FIELDS.filter((key) =>
    Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined,
  );
  if (present.length > 0) {
    throw new BadRequestError(
      "Client-supplied payment totals are not accepted; payable totals are calculated server-side.",
      { code: "CLIENT_CONTROLLED_TOTAL_FORBIDDEN", forbiddenFields: present },
    );
  }
}

router.post(
  "/",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    assertNoClientPaymentTotal(req.body);
    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const idempotencyKeyHeader = req.header("Idempotency-Key");
    if (!idempotencyKeyHeader || idempotencyKeyHeader.length > 128) {
      throw new BadRequestError("Idempotency-Key header is required and must be at most 128 characters");
    }

    const requestHash = hashObject({
      flightId: parsed.data.flightId,
      passenger: parsed.data.passenger,
      walletAddress: req.user?.walletAddress,
      ...(parsed.data.offerRef && { offerRef: parsed.data.offerRef }),
      ...(parsed.data.repriceAccepted !== undefined && {
        repriceAccepted: parsed.data.repriceAccepted,
      }),
    });

    const bookingRepo = AppDataSource.getRepository(Booking);
    const idempotencyRepo = AppDataSource.getRepository(IdempotencyKey);

    const idem = await getOrCreateIdempotencyKey({
      key: idempotencyKeyHeader,
      method: "POST",
      path: "/api/v1/bookings",
      requestHash,
    });

    if (
      idem.method !== "POST" ||
      idem.path !== "/api/v1/bookings" ||
      idem.requestHash !== requestHash
    ) {
      throw new ConflictError("Idempotency key reuse with different request");
    }

    if (idem.resourceId) {
      const existing = await bookingRepo.findOne({
        where: { id: idem.resourceId },
      });
      if (existing) {
        return res
          .status(200)
          .json({ success: true, data: existing, idempotent: true });
      }
    }

    try {
      const orchestrationService = new BookingOrchestrationService();
      const booking = await orchestrationService.createBooking({
        flightId: parsed.data.flightId,
        passenger: parsed.data.passenger,
        idempotencyKey: idempotencyKeyHeader,
        walletAddress: req.user?.walletAddress,
        offerRef: parsed.data.offerRef,
        repriceAccepted: parsed.data.repriceAccepted,
      });

      // Update idempotency key with resource ID
      idem.resourceId = booking.id;
      await idempotencyRepo.save(idem);

      return res.status(201).json({
        success: true,
        data: booking,
      });
    } catch (error: any) {
      // Log the internal error details server-side only; never expose supplier
      // messages to the API caller.
      logger.error("Booking creation failed", { error: error.message });
      
      if (error instanceof AppError) {
        throw error;
      }
      if (error.message === "Flight not found") {
        throw new NotFoundError(error.message);
      }
      throw new ConflictError(error.message || "Booking failed");
    }
  }),
);

router.post(
  "/from-offer",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user?.walletAddress) {
      throw new UnauthorizedError("Authenticated traveler wallet is required");
    }

    const parsed = createValidatedOfferBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const idempotencyKeyHeader = req.header("Idempotency-Key");
    if (!idempotencyKeyHeader || idempotencyKeyHeader.length > 128) {
      throw new BadRequestError("Idempotency-Key header is required and must be at most 128 characters");
    }

    const requestHash = hashObject({
      flightId: parsed.data.flightId,
      passenger: parsed.data.passenger,
      walletAddress: req.user.walletAddress,
      offerRef: parsed.data.offerRef,
      ...(parsed.data.repriceAccepted !== undefined && {
        repriceAccepted: parsed.data.repriceAccepted,
      }),
    });

    const bookingRepo = AppDataSource.getRepository(Booking);
    const idempotencyRepo = AppDataSource.getRepository(IdempotencyKey);

    const idem = await getOrCreateIdempotencyKey({
      key: idempotencyKeyHeader,
      method: "POST",
      path: "/api/v1/bookings/from-offer",
      requestHash,
    });

    if (
      idem.method !== "POST" ||
      idem.path !== "/api/v1/bookings/from-offer" ||
      idem.requestHash !== requestHash
    ) {
      throw new ConflictError("Idempotency key reuse with different request");
    }

    if (idem.resourceId) {
      const existing = await bookingRepo.findOne({ where: { id: idem.resourceId } });
      if (existing) {
        return res.status(200).json({ success: true, data: existing, idempotent: true });
      }
    }

    const orchestrationService = new BookingOrchestrationService();
    const booking = await orchestrationService.createPendingBookingFromValidatedOffer({
      flightId: parsed.data.flightId,
      passenger: parsed.data.passenger,
      idempotencyKey: idempotencyKeyHeader,
      walletAddress: req.user.walletAddress,
      offerRef: parsed.data.offerRef,
      repriceAccepted: parsed.data.repriceAccepted,
    });

    idem.resourceId = booking.id;
    await idempotencyRepo.save(idem);

    return res.status(201).json({
      success: true,
      data: booking,
    });
  }),
);

router.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });
    if (!booking) {
      throw new NotFoundError("Booking not found");
    }
    return res.json({ success: true, data: booking });
  }),
);

router.post(
  "/:id/submit-onchain",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ signedXdr: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error");
    }

    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });
    if (!booking) {
      throw new NotFoundError("Booking not found");
    }

    if (booking.status !== "paid" && booking.status !== "onchain_pending") {
      throw new ConflictError("Booking not ready for on-chain submission");
    }

    // Offer expiration is enforced again at the payment/submission boundary:
    // an offer that was live at booking creation may have expired while the
    // traveler completed payment (#918).
    if (booking.supplierOfferId) {
      await supplierOfferStore.requireActive(booking.supplierOfferId);
    }

    booking.status = "onchain_pending";
    await bookingRepo.save(booking);

    const result = await withRetries(
      async () => {
        const r = await submitSignedSorobanXdr(parsed.data.signedXdr);
        return r;
      },
      { retries: 3, baseDelayMs: 300 },
    );

    booking.sorobanTxHash = result.txHash;
    booking.status = "onchain_submitted";
    booking.contractSubmitAttempts = (booking.contractSubmitAttempts || 0) + 1;
    await bookingRepo.save(booking);

    return res
      .status(202)
      .json({ success: true, data: booking, soroban: result });
  }),
);

// req.body is a raw Buffer here because app.ts registers express.raw() for this path before express.json()
router.post(
  "/webhook/stripe",
  asyncHandler(async (req: Request, res: Response) => {
    const sig = req.headers["stripe-signature"];
    if (!stripeWebhookSecret) {
      throw new InternalServerError("Stripe webhook secret not configured");
    }
    if (!sig || typeof sig !== "string") {
      throw new BadRequestError("Missing stripe-signature header");
    }

    let event;
    try {
      event = getStripe().webhooks.constructEvent(
        req.body as Buffer,
        sig,
        stripeWebhookSecret,
      );
    } catch (err: any) {
      throw new BadRequestError(err.message || "Invalid signature");
    }

    if (event.type === "payment_intent.succeeded") {
      const intent = event.data.object as any;
      const bookingRepo = AppDataSource.getRepository(Booking);
      const booking = await bookingRepo.findOne({
        where: { stripePaymentIntentId: intent.id },
      });
      if (booking) {
        booking.status = "paid";
        await bookingRepo.save(booking);
        try {
          const ws = getWebSocketServer();
          ws.broadcastBookingStatus(booking.id, booking.status);
        } catch (e) {
          logger.warn(
            "WebSocket server not ready - skipping booking status broadcast",
          );
        }
      }
    }

    return res.json({ received: true });
  }),
);

router.get(
  "/:id/transaction-status",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });

    if (!booking) {
      throw new NotFoundError("Booking not found");
    }

    if (!booking.sorobanTxHash) {
      return res.json({
        success: true,
        data: {
          bookingStatus: booking.status,
          transactionStatus: null,
        },
      });
    }

    // #784: single idempotent confirm transition — re-polling an already
    // settled transaction no longer re-saves or re-broadcasts.
    const { outcome, changed, booking: updated, transactionStatus: txStatus } =
      await confirmBookingTx(booking.id);

    if (changed) {
      try {
        const ws = getWebSocketServer();
        ws.broadcastBookingStatus(updated.id, updated.status);
      } catch (e) {
        logger.warn(
          "WebSocket server not ready - skipping booking status broadcast",
        );
      }
    }

    return res.json({
      success: true,
      data: {
        bookingStatus: updated.status,
        transactionStatus: txStatus,
        confirmOutcome: outcome,
      },
    });
  }),
);

router.patch(
  "/:id/passengers/:passengerId",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = passengerUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const passengerRepo = AppDataSource.getRepository(Passenger);
    const passenger = await passengerRepo.findOne({ where: { id: req.params.passengerId } });
    if (!passenger) {
      throw new NotFoundError("Passenger not found");
    }

    Object.assign(passenger, parsed.data);
    await passengerRepo.save(passenger);

    return res.json({ success: true, data: passenger });
  }),
);

router.post(
  "/:id/passengers/:passengerId/correct-name",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = nameCorrectionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });
    if (!booking) {
      throw new NotFoundError("Booking not found");
    }

    const passengerRepo = AppDataSource.getRepository(Passenger);
    const passenger = await passengerRepo.findOne({ where: { id: req.params.passengerId } });
    if (!passenger) {
      throw new NotFoundError("Passenger not found");
    }

    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.requestNameCorrection(
      req.params.id,
      req.params.passengerId,
      parsed.data.correctedName,
      parsed.data.reason,
    );

    return res.status(201).json({ success: true, data: result });
  }),
);

router.post(
  "/:id/passengers/:passengerId/correct-name/:correctionId/approve",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = correctionApprovalSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.approveNameCorrection(
      req.params.correctionId,
      parsed.data.reviewedBy,
    );

    return res.json({ success: true, data: result });
  }),
);

router.post(
  "/:id/passengers/:passengerId/correct-name/:correctionId/reject",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = correctionRejectionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.rejectNameCorrection(
      req.params.correctionId,
      parsed.data.reason,
    );

    return res.json({ success: true, data: result });
  }),
);

router.post(
  "/:id/passengers/:passengerId/verify-document",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = documentVerificationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }

    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.verifyAgainstDocument(
      req.params.passengerId,
      parsed.data.documentType,
      parsed.data.documentNumber,
    );

    return res.json({ success: true, data: result });
  }),
);

router.get(
  "/:id/passengers/:passengerId/name-history",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const history = orchestrationService.getPassengerNameHistory(
      req.params.id,
      req.params.passengerId,
    );

    return res.json({ success: true, data: history });
  }),
);

router.get(
  "/:id/passengers/:passengerId/name-change-fee",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const isMinor = req.query.minor === "true";
    const orchestrationService = new BookingOrchestrationService();
    const fee = orchestrationService.calculateNameChangeFee(req.params.id, isMinor);

    return res.json({ success: true, data: fee });
  }),
);

router.get(
  "/:id/fare-rules",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const rules = await orchestrationService.getBookingFareRules(req.params.id);
    return res.json({ success: true, data: rules });
  }),
);

router.get(
  "/:id/fare-rules/parsed",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.getBookingFareRulesWithParsing(req.params.id);
    return res.json({ success: true, data: result });
  }),
);

router.get(
  "/:id/change-fee-tiers",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const tiers = await orchestrationService.getChangeFeeTiers(req.params.id);
    return res.json({ success: true, data: tiers });
  }),
);

router.get(
  "/:id/cancellation-tiers",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const tiers = await orchestrationService.getCancellationTiers(req.params.id);
    return res.json({ success: true, data: tiers });
  }),
);

const changeFlightSchema = z.object({
  newFlightId: z.string().uuid("Must be a valid flight UUID"),
});

router.post(
  "/:id/change-quote",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = changeFlightSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }
    const orchestrationService = new BookingOrchestrationService();
    const quote = await orchestrationService.calculateBookingChangeFeeWithFlight(
      req.params.id,
      parsed.data.newFlightId,
    );
    return res.json({ success: true, data: quote });
  }),
);

const changeFeeQuerySchema = z.object({
  newDate: z.string().min(1, "newDate query parameter is required"),
});

router.get(
  "/:id/change-fee",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = changeFeeQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }
    const orchestrationService = new BookingOrchestrationService();
    const quote = await orchestrationService.calculateBookingChangeFee(
      req.params.id,
      parsed.data.newDate,
    );
    return res.json({ success: true, data: quote });
  }),
);

router.get(
  "/:id/cancellation-refund",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const refund = await orchestrationService.calculateBookingCancellationRefund(req.params.id);
    return res.json({ success: true, data: refund });
  }),
);

router.post(
  "/:id/cancel",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.processCancellation(req.params.id);
    return res.json({ success: true, data: result });
  }),
);

const upgradeQuerySchema = z.object({
  targetClass: z.enum(["economy", "premium_economy", "business", "first"]),
});

router.get(
  "/:id/upgrade-price",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = upgradeQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }
    const orchestrationService = new BookingOrchestrationService();
    const quote = await orchestrationService.calculateUpgradePrice(
      req.params.id,
      parsed.data.targetClass,
    );
    return res.json({ success: true, data: quote });
  }),
);

router.post(
  "/:id/upgrade",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = upgradeQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError("Validation error", parsed.error.flatten());
    }
    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.processUpgrade(
      req.params.id,
      parsed.data.targetClass,
    );
    return res.json({ success: true, data: result });
  }),
);

// Group Booking schemas
const createGroupBookingSchema = z.object({
  groupName: z.string().min(1).max(255),
  flightId: z.string().uuid(),
  organizerEmail: z.string().email(),
  memberEmails: z.array(z.string().email()).min(1).max(50),
  splitMethod: z.enum(['equal', 'custom', 'percentage']).default('equal'),
  corporateAccountId: z.string().uuid().optional(),
  costCenter: z.string().optional(),
  department: z.string().optional(),
  bookingPolicyId: z.string().uuid().optional(),
});

const groupCheckInSchema = z.object({
  seatAllocations: z.record(z.string()).optional(),
});

router.post(
  '/group',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = createGroupBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Validation error', parsed.error.flatten());
    }

    const orchestrationService = new BookingOrchestrationService();
    const groupBooking = await orchestrationService.createGroupBooking(parsed.data);

    return res.status(201).json({
      success: true,
      data: groupBooking,
    });
  }),
);

router.post(
  '/:id/group-checkin',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = groupCheckInSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new BadRequestError('Validation error', parsed.error.flatten());
    }

    const orchestrationService = new BookingOrchestrationService();
    const result = await orchestrationService.groupCheckIn(
      req.params.id,
      parsed.data.seatAllocations,
    );

    return res.json({ success: true, data: result });
  }),
);

router.get(
  '/group/:id',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const orchestrationService = new BookingOrchestrationService();
    const groupBooking = await orchestrationService.getGroupBooking(req.params.id);

    if (!groupBooking) {
      throw new NotFoundError('Group booking not found');
    }

    return res.json({ success: true, data: groupBooking });
  }),
);

const baggageQuerySchema = z.object({
  class: z.enum(["economy", "premium_economy", "business", "first"]).optional(),
  bags: z.coerce.number().int().min(0).max(10).optional(),
  heaviestBagKg: z.coerce.number().min(0).max(100).optional(),
});

/**
 * GET /bookings/:id/baggage-allowance (issue #387)
 * Returns the checked/carry-on baggage allowance for a booking, based on
 * its flight's airline and a cabin class (the booking record itself has
 * no stored cabin class, so it defaults to economy — pass ?class= to
 * preview the allowance for a different class, e.g. before upgrading).
 * When bags/heaviestBagKg are supplied, also returns the excess fee.
 */
router.get(
  "/:id/baggage-allowance",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = baggageQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError("Invalid query parameters", parsed.error.flatten());
    }

    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });
    if (!booking) {
      throw new NotFoundError("Booking not found");
    }

    const cabinClass = parsed.data.class ?? "economy";
    const airlineCode = booking.flight?.airlineCode ?? "";

    if (parsed.data.bags !== undefined && parsed.data.heaviestBagKg !== undefined) {
      const result = baggageService.calculateExcessFee(
        airlineCode,
        cabinClass,
        parsed.data.bags,
        parsed.data.heaviestBagKg,
      );
      return res.json({
        success: true,
        data: { ...result, cabinClass, restrictions: RESTRICTION_NOTES },
      });
    }

    const allowance = baggageService.getAllowance(airlineCode, cabinClass);
    return res.json({
      success: true,
      data: { allowance, cabinClass, restrictions: RESTRICTION_NOTES },
    });
  }),
);

const wheelchairSchema = z.object({
  type: z.enum(['ramp', 'boarding', 'cabin', 'stretcher'] as const),
  notes: z.string().max(500).optional(),
});

const medicalOxygenSchema = z.object({
  type: z.enum(['portable_concentrator', 'cylinder'] as const),
  flowRateLpm: z.number().int().positive().max(15).optional(),
  quantity: z.number().int().positive().max(10).optional(),
  notes: z.string().max(500).optional(),
});

const specialMealSchema = z.object({
  mealType: z.string().min(2).max(10),
  notes: z.string().max(500).optional(),
});

const serviceAnimalSchema = z.object({
  animalType: z.enum(['guide_dog', 'hearing_dog', 'emotional_support', 'psychiatric', 'other'] as const),
  breed: z.string().max(100).optional(),
  weightKg: z.number().int().positive().max(200).optional(),
  notes: z.string().max(500).optional(),
});

const accessibilityPreferenceSchema = z.object({
  priorityBoarding: z.boolean().default(false),
  extraLegroomPreferred: z.boolean().default(false),
  bulkheadSeatRequired: z.boolean().default(false),
  aisleChairRequired: z.boolean().default(false),
  deafOrHardOfHearing: z.boolean().default(false),
  blindOrLowVision: z.boolean().default(false),
  cognitiveAssistance: z.boolean().default(false),
  notes: z.string().max(1000).optional(),
});

const specialAssistanceSchema = z.object({
  requiresWheelchair: z.boolean().default(false),
  wheelchair: wheelchairSchema.optional(),
  requiresMedicalOxygen: z.boolean().default(false),
  medicalOxygen: medicalOxygenSchema.optional(),
  specialMeal: z.boolean().default(false),
  meal: specialMealSchema.optional(),
  hasServiceAnimal: z.boolean().default(false),
  serviceAnimal: serviceAnimalSchema.optional(),
  accessibilityNeeds: accessibilityPreferenceSchema.optional(),
  otherNeeds: z.string().max(2000).optional(),
});

router.put(
  '/:id/passengers/:passengerId/special-assistance',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = specialAssistanceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Validation error', parsed.error.flatten());
    }

    const bookingRepo = AppDataSource.getRepository(Booking);
    const booking = await bookingRepo.findOne({ where: { id: req.params.id } });
    if (!booking) throw new NotFoundError('Booking not found');

    const passengerRepo = AppDataSource.getRepository(Passenger);
    const passenger = await passengerRepo.findOne({ where: { id: req.params.passengerId } });
    if (!passenger) throw new NotFoundError('Passenger not found');

    const request = parsed.data as SpecialAssistanceRequest;
    const validationErrors = specialAssistanceService.validateAssistanceRequest(request);
    if (validationErrors.length > 0) {
      throw new BadRequestError('Invalid assistance request', validationErrors);
    }

    const result = await specialAssistanceService.updateAssistance(
      req.params.id,
      req.params.passengerId,
      request,
    );

    res.json({
      success: true,
      data: {
        assistance: mapPassengerToRequest(result.passenger),
        notification: result.notification,
      },
    });
  }),
);

router.get(
  '/:id/passengers/:passengerId/special-assistance',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const passengerRepo = AppDataSource.getRepository(Passenger);
    const passenger = await passengerRepo.findOne({ where: { id: req.params.passengerId } });
    if (!passenger) throw new NotFoundError('Passenger not found');

    const result = await specialAssistanceService.getAssistance(passenger);

    res.json({
      success: true,
      data: result,
    });
  }),
);

router.post(
  '/:id/passengers/:passengerId/special-assistance/validate',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = specialAssistanceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Validation error', parsed.error.flatten());
    }

    const errors = specialAssistanceService.validateAssistanceRequest(
      parsed.data as SpecialAssistanceRequest,
    );

    res.json({
      success: true,
      data: { valid: errors.length === 0, errors },
    });
  }),
);

export const bookingRoutes = router;

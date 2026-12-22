import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/errorHandler';
import { CarbonOffsetService } from '../../services/carbonOffsetService';
import { sustainabilityPreferencesService } from '../../services/sustainabilityPreferences';
import { requireAdmin } from '../../middleware/adminAuth';
import { logger } from '../../utils/logger';
import { BadRequestError, NotFoundError } from '../../utils/errors';

const router = Router();
const carbonService = CarbonOffsetService.getInstance();

const estimateSchema = z.object({
  flightId: z.string().min(1),
  cabinClass: z.enum(['economy', 'premium_economy', 'business', 'first']).default('economy'),
});

const purchaseSchema = z.object({
  userId: z.string().min(1),
  flightId: z.string().min(1),
  projectId: z.string().min(1),
  amountCents: z.number().int().positive(),
  bookingId: z.string().optional(),
});

const offsetCostSchema = z.object({
  footprintKg: z.number().int().positive(),
  projectId: z.string().min(1),
});

const carbonNeutralSchema = z.object({
  userId: z.string().min(1),
  flightId: z.string().min(1),
  bookingId: z.string().min(1),
  projectId: z.string().min(1).optional(),
  cabinClass: z
    .enum(['economy', 'premium_economy', 'business', 'first'])
    .default('economy'),
});

const reportQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

const preferencesUpdateSchema = z.object({
  userId: z.string().min(1),
  showEmissionsEstimates: z.boolean().optional(),
  showOffsetOptions: z.boolean().optional(),
  showUncertaintyDetails: z.boolean().optional(),
  autoIncludeOffsetInPrice: z.literal(false).optional(),
});

/**
 * GET /api/v1/carbon/projects
 * List available offset projects
 */
router.get(
  '/projects',
  asyncHandler(async (_req: Request, res: Response) => {
    const projects = await carbonService.getOffsetProjects();
    return res.json({ success: true, data: projects });
  }),
);

/**
 * POST /api/v1/carbon/estimate
 * Estimate carbon footprint for a flight
 */
router.post(
  '/estimate',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = estimateSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const footprint = await carbonService.calculateFlightFootprint(
      parsed.data.flightId,
      parsed.data.cabinClass,
    );

    return res.json({ success: true, data: footprint });
  }),
);

/**
 * POST /api/v1/carbon/offset-cost
 * Calculate cost to offset a given footprint with a specific project
 */
router.post(
  '/offset-cost',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = offsetCostSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const cost = await carbonService.calculateOffsetCost(
      parsed.data.footprintKg,
      parsed.data.projectId,
    );

    return res.json({ success: true, data: cost });
  }),
);

/**
 * POST /api/v1/carbon/purchase
 * Purchase carbon offsets for a flight
 */
router.post(
  '/purchase',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = purchaseSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    try {
      const certificate = await carbonService.purchaseOffset(parsed.data);
      return res.status(201).json({ success: true, data: certificate });
    } catch (error: any) {
      logger.error('Failed to purchase carbon offset', error);
      throw new BadRequestError(error.message || 'Failed to purchase carbon offset');
    }
  }),
);

/**
 * GET /api/v1/carbon/quote?flightId=&cabinClass=
 * Prices the carbon-neutral option for a flight across all active projects.
 */
router.get(
  '/quote',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = estimateSchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const quote = await carbonService.getCarbonNeutralQuote(
      parsed.data.flightId,
      parsed.data.cabinClass,
    );

    return res.json({ success: true, data: quote });
  }),
);

/**
 * POST /api/v1/carbon/carbon-neutral-booking
 * Offsets a booking in one step, defaulting to the cheapest active project.
 */
router.post(
  '/carbon-neutral-booking',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = carbonNeutralSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const certificate = await carbonService.purchaseCarbonNeutralBooking(parsed.data);
    return res.status(201).json({ success: true, data: certificate });
  }),
);

/**
 * GET /api/v1/carbon/report?from=&to=  (admin)
 * Platform-wide sustainability reporting.
 */
router.get(
  '/report',
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = reportQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const report = await carbonService.getPlatformSustainabilityReport({
      from: parsed.data.from ? new Date(parsed.data.from) : undefined,
      to: parsed.data.to ? new Date(parsed.data.to) : undefined,
    });

    return res.json({ success: true, data: report });
  }),
);

/**
 * GET /api/v1/carbon/certificate/:purchaseId
 * Download certificate PDF for an offset purchase
 */
router.get(
  '/certificate/:purchaseId',
  asyncHandler(async (req: Request, res: Response) => {
    const offset = await carbonService.getOffsetPurchase(req.params.purchaseId);
    if (!offset) throw new NotFoundError('Offset purchase not found');

    const pdfBuffer = await carbonService.generateCertificate(req.params.purchaseId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="carbon-certificate-${offset.certificateRef || req.params.purchaseId}.pdf"`);
    return res.send(pdfBuffer);
  }),
);

/**
 * GET /api/v1/carbon/stats?userId=
 * User sustainability stats
 */
router.get(
  '/stats',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = z
      .object({ userId: z.string().min(1) })
      .safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const stats = await carbonService.getUserSustainabilityStats(parsed.data.userId);
    return res.json({ success: true, data: stats });
  }),
);

/**
 * GET /api/v1/carbon/preferences?userId=
 * Read traveler sustainability display preferences
 */
router.get(
  '/preferences',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = z
      .object({ userId: z.string().min(1) })
      .safeParse(req.query);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const preferences = sustainabilityPreferencesService.getPreferences(parsed.data.userId);
    return res.json({ success: true, data: preferences });
  }),
);

/**
 * PUT /api/v1/carbon/preferences
 * Update traveler sustainability display preferences without affecting booking prices
 */
router.put(
  '/preferences',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = preferencesUpdateSchema.safeParse(req.body);
    if (!parsed.success) throw new BadRequestError('Validation error', parsed.error.flatten());

    const { userId, ...patch } = parsed.data;
    const preferences = sustainabilityPreferencesService.updatePreferences(userId, patch);
    return res.json({ success: true, data: preferences });
  }),
);

export const carbonRoutes = router;

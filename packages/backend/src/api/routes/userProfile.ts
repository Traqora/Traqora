import { Router, Request, Response } from 'express';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { AppDataSource } from '../../db/dataSource';
import { UserProfile } from '../../db/entities/UserProfile';
import { requireAuth } from '../../middleware/authMiddleware';
import { asyncHandler } from '../../utils/errorHandler';
import { BadRequestError } from '../../utils/errors';

const travelPreferencesSchema = z.object({
  seatPreference: z.enum(['aisle', 'window', 'middle']).optional(),
  mealPreference: z.string().trim().max(100).optional(),
  preferredCabinClass: z.enum(['economy', 'premium_economy', 'business', 'first']).optional(),
  frequentFlyerNumbers: z.record(z.string().trim().max(64)).optional(),
}).strict();

const profileUpdateSchema = z.object({
  displayName: z.string().trim().max(80).nullable().optional(),
  bio: z.string().trim().max(500).nullable().optional(),
  avatarUrl: z.string().trim().max(2048).url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'https:' || protocol === 'http:';
  }, 'Avatar URL must use HTTP or HTTPS').nullable().optional(),
  travelPreferences: travelPreferencesSchema.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one profile field is required');

type ProfileRepository = Pick<Repository<UserProfile>, 'findOne' | 'create' | 'save'>;

export function createUserProfileRouter(
  getRepository: () => ProfileRepository = () => AppDataSource.getRepository(UserProfile),
) {
  const router = Router();

  router.get('/', requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const walletAddress = req.user?.walletAddress;
    if (!walletAddress) throw new BadRequestError('Authenticated user is required');

    const profile = await getRepository().findOne({ where: { userId: walletAddress } });
    return res.json({
      success: true,
      data: profile ?? {
        userId: walletAddress,
        displayName: null,
        bio: null,
        avatarUrl: null,
        travelPreferences: null,
      },
    });
  }));

  router.patch('/', requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const walletAddress = req.user?.walletAddress;
    if (!walletAddress) throw new BadRequestError('Authenticated user is required');

    const parsed = profileUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new BadRequestError('Validation error', parsed.error.flatten());
    }

    const repository = getRepository();
    const existing = await repository.findOne({ where: { userId: walletAddress } });
    const profile = existing
      ? Object.assign(existing, parsed.data)
      : repository.create({
          userId: walletAddress,
          displayName: null,
          bio: null,
          avatarUrl: null,
          travelPreferences: null,
          ...parsed.data,
        });

    await repository.save(profile);
    return res.json({ success: true, data: profile });
  }));

  return router;
}

export const userProfileRoutes = createUserProfileRouter();
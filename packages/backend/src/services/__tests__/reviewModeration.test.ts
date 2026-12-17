import { assertCanModerateReview, ReviewService } from '../reviewService';

const reviewRepo = {
  findOne: jest.fn(),
  save: jest.fn(async (entity: any) => entity),
};

jest.mock('../../db/dataSource', () => ({
  AppDataSource: {
    getRepository: jest.fn(() => reviewRepo),
  },
}));

jest.mock('../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

describe('Review moderation role checks and audit recording (#1382)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects unauthorized roles such as support with 403 ForbiddenError', async () => {
    expect(() => assertCanModerateReview('admin-1', 'support', 'Spam review')).toThrow(
      /Only admin or super_admin/,
    );

    await expect(
      ReviewService.getInstance().moderateReview(
        'rev-1',
        'rejected',
        { actorId: 'support-1', role: 'support' },
        'Spam content',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(reviewRepo.findOne).not.toHaveBeenCalled();
  });

  it('requires a non-empty moderation reason and actorId', async () => {
    await expect(
      ReviewService.getInstance().moderateReview(
        'rev-1',
        'rejected',
        { actorId: 'admin-1', role: 'admin' },
        '   ',
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      ReviewService.getInstance().moderateReview(
        'rev-1',
        'rejected',
        { actorId: '', role: 'super_admin' },
        'Policy violation',
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('records actor, role, reason, and history on review metadata for authorized moderators', async () => {
    reviewRepo.findOne.mockResolvedValue({
      id: 'rev-1',
      status: 'pending',
      metadata: null,
    });

    const saved = await ReviewService.getInstance().moderateReview(
      'rev-1',
      'rejected',
      { actorId: 'admin-42', role: 'admin' },
      'Contains promotional links',
    );

    expect(saved.status).toBe('rejected');
    expect(saved.metadata).toMatchObject({
      moderatedBy: 'admin-42',
      moderatorRole: 'admin',
      moderationReason: 'Contains promotional links',
    });
    expect(Array.isArray(saved.metadata?.moderationHistory)).toBe(true);
    expect((saved.metadata?.moderationHistory as any[])[0]).toMatchObject({
      actorId: 'admin-42',
      role: 'admin',
      status: 'rejected',
      reason: 'Contains promotional links',
    });
  });
});

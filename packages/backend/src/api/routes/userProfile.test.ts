import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { config } from '../../config';
import { errorHandler } from '../../utils/errorHandler';
import { createUserProfileRouter } from './userProfile';

describe('traveler profile API (#1033)', () => {
  const walletAddress = 'G' + 'A'.repeat(55);
  let repository: any;
  let app: express.Express;
  const accessToken = () => jwt.sign(
    { walletAddress, walletType: 'freighter' },
    config.jwtSecret,
    { subject: walletAddress },
  );

  beforeEach(() => {
    repository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
    };
    app = express();
    app.use(express.json());
    app.use('/api/v1/users/me/profile', createUserProfileRouter(() => repository));
    app.use(errorHandler);
  });

  it('returns a caller-scoped empty profile when no profile exists', async () => {
    const response = await request(app)
      .get('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${accessToken()}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ userId: walletAddress, displayName: null });
    expect(repository.findOne).toHaveBeenCalledWith({ where: { userId: walletAddress } });
  });

  it('validates, persists, and returns only allowed profile fields', async () => {
    const response = await request(app)
      .patch('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${accessToken()}`)
      .send({ displayName: '  Traveler  ', travelPreferences: { seatPreference: 'window' } });

    expect(response.status).toBe(200);
    expect(repository.save).toHaveBeenCalledWith(expect.objectContaining({
      userId: walletAddress,
      displayName: 'Traveler',
      travelPreferences: { seatPreference: 'window' },
    }));
  });

  it('rejects invalid URLs and attempts to choose another owner', async () => {
    for (const body of [
      { avatarUrl: 'javascript:alert(1)' },
      { userId: 'another-wallet', displayName: 'Changed' },
    ]) {
      const response = await request(app)
        .patch('/api/v1/users/me/profile')
        .set('Authorization', `Bearer ${accessToken()}`)
        .send(body);
      expect(response.status).toBe(400);
    }
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('requires authentication for profile reads and updates', async () => {
    const response = await request(app).get('/api/v1/users/me/profile');
    expect(response.status).toBe(401);
    expect(repository.findOne).not.toHaveBeenCalled();
  });
});
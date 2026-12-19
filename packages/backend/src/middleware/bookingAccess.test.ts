jest.mock('../db/dataSource', () => ({
  AppDataSource: {
    getRepository: jest.fn(),
  },
}));

import { AppDataSource } from '../db/dataSource';
import { NotFoundError, UnauthorizedError } from '../utils/errors';
import { getBookingForRequester } from './bookingAccess';

describe('booking requester ownership', () => {
  const wallet = 'G' + 'A'.repeat(55);
  let findOne: jest.Mock;

  beforeEach(() => {
    findOne = jest.fn();
    (AppDataSource.getRepository as jest.Mock).mockReturnValue({ findOne });
  });

  it('allows the authenticated wallet recorded on the booking', async () => {
    const booking = { id: 'booking-1', walletAddress: wallet, passenger: { sorobanAddress: 'G' + 'B'.repeat(55) } };
    findOne.mockResolvedValue(booking);

    await expect(getBookingForRequester('booking-1', { user: { walletAddress: wallet } } as any, []))
      .resolves.toBe(booking);
  });

  it('preserves access to legacy rows using the passenger wallet when booking owner is absent', async () => {
    const booking = { id: 'legacy-booking', walletAddress: null, passenger: { sorobanAddress: wallet } };
    findOne.mockResolvedValue(booking);

    await expect(getBookingForRequester('legacy-booking', { user: { walletAddress: wallet } } as any, []))
      .resolves.toBe(booking);
  });

  it('hides another wallet owner’s booking as not found', async () => {
    findOne.mockResolvedValue({
      id: 'booking-1',
      walletAddress: 'G' + 'B'.repeat(55),
      passenger: { sorobanAddress: 'G' + 'B'.repeat(55) },
    });

    await expect(getBookingForRequester('booking-1', { user: { walletAddress: wallet } } as any, []))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('requires an authenticated wallet before querying bookings', async () => {
    await expect(getBookingForRequester('booking-1', {} as any, []))
      .rejects.toBeInstanceOf(UnauthorizedError);
    expect(findOne).not.toHaveBeenCalled();
  });
});
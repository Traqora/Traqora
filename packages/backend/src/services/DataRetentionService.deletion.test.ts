jest.mock('../db/dataSource', () => ({
  AppDataSource: {
    getRepository: jest.fn(),
    transaction: jest.fn(),
  },
  initDataSource: jest.fn().mockResolvedValue(undefined),
}));

import { AppDataSource } from '../db/dataSource';
import { AccountDeletionRequest } from '../db/entities/AccountDeletionRequest';
import { DataRetentionService } from './DataRetentionService';

describe('DataRetentionService account deletion', () => {
  let request: any;
  let repository: any;
  let transactionRepository: any;
  let manager: any;
  let revokeSessions: jest.Mock;

  beforeEach(() => {
    request = {
      id: 'deletion-request-id',
      userId: 'G' + 'A'.repeat(55),
      status: 'pending',
      requestedAt: new Date('2025-01-01T00:00:00Z'),
      processedAt: null,
    };
    repository = {
      find: jest.fn().mockResolvedValueOnce([request]).mockResolvedValueOnce([]),
      remove: jest.fn(),
    };
    transactionRepository = {
      findOne: jest.fn().mockResolvedValue(request),
      save: jest.fn(async (value) => value),
    };
    manager = {
      getRepository: jest.fn().mockReturnValue(transactionRepository),
      query: jest.fn().mockResolvedValue([]),
    };
    revokeSessions = jest.fn().mockResolvedValue(undefined);
    (AppDataSource.getRepository as jest.Mock).mockReturnValue(repository);
    (AppDataSource.transaction as jest.Mock).mockImplementation(
      (callback: (manager: unknown) => Promise<unknown>) => callback(manager),
    );
  });

  it('erases account-only data and retains booking and passenger records', async () => {
    const service = new DataRetentionService([], revokeSessions);
    const result = await service.processDeletionRequests(new Date('2025-03-01T00:00:00Z'));

    expect(result.completedRequests).toBe(1);
    expect(revokeSessions).toHaveBeenCalledWith(request.userId);
    expect(transactionRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed', processedAt: new Date('2025-03-01T00:00:00Z') }),
    );
    const queries = manager.query.mock.calls.map(([sql]: [string]) => sql);
    expect(queries).toContain('DELETE FROM "user_profiles" WHERE "userId" = $1');
    expect(queries).toContain('DELETE FROM "user_preferences" WHERE "userId" = $1');
    expect(queries).toContain('DELETE FROM "search_history_entries" WHERE "userId" = $1');
    expect(queries).toContain('DELETE FROM "saved_searches" WHERE "userId" = $1');
    expect(queries).toContain('UPDATE "bookings" SET "walletAddress" = NULL WHERE "walletAddress" = $1');
    expect(queries.some((sql: string) => /DELETE FROM "(bookings|passengers|consent_records)"/.test(sql))).toBe(false);
  });

  it('leaves a request pending when account erasure fails', async () => {
    manager.query.mockRejectedValueOnce(new Error('database unavailable'));
    const service = new DataRetentionService([], revokeSessions);

    const result = await service.processDeletionRequests(new Date('2025-03-01T00:00:00Z'));

    expect(result.completedRequests).toBe(0);
    expect(request.status).toBe('pending');
    expect(transactionRepository.save).not.toHaveBeenCalled();
    expect(repository.remove).not.toHaveBeenCalled();
  });

  it('never applies audit expiry to pending requests', async () => {
    const service = new DataRetentionService([], revokeSessions);
    await service.processDeletionRequests(new Date('2026-01-01T00:00:00Z'));

    const retentionFilter = repository.find.mock.calls[1][0].where;
    expect(retentionFilter.status.type).toBe('in');
    expect(retentionFilter.processedAt).toBeDefined();
  });
});
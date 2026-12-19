import cron from 'node-cron';
import { AppDataSource } from '../db/dataSource';
import { supplierOfferStore } from '../services/supplierOfferStore';
import { createJobLogger } from './jobLogger';

/** Delete expired supplier offers that were never booked (#1050). */
export async function runSupplierOfferCleanup(
  purge: () => Promise<number> = () => supplierOfferStore.purgeExpired(),
): Promise<void> {
  const log = createJobLogger('supplier-offer-cleanup');
  log.start();
  try {
    log.complete({ offersDeleted: await purge() });
  } catch (error) {
    log.fail({
      step: 'purge_expired_offers',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export const initSupplierOfferCleanupCron = (): void => {
  cron.schedule('17 * * * *', () => {
    // Development without Postgres never initializes the data source.
    if (AppDataSource.isInitialized) void runSupplierOfferCleanup();
  });
};

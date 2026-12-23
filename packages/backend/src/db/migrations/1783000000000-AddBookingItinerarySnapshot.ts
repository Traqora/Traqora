import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Persist a frozen itinerary snapshot on each booking (#1060).
 * Nullable: existing bookings and bookings without a supplier offer stay
 * valid; the snapshot is populated at creation time going forward.
 */
export class AddBookingItinerarySnapshot1783000000000 implements MigrationInterface {
  name = 'AddBookingItinerarySnapshot1783000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "itinerarySnapshot" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "bookings" DROP COLUMN IF EXISTS "itinerarySnapshot"`);
  }
}

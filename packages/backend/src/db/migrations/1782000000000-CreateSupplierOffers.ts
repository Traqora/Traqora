import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Persist supplier offers at search time and link bookings to them (#1050).
 * The booking column is nullable: bookings made without a supplier offer, and
 * all existing ones, stay valid.
 */
export class CreateSupplierOffers1782000000000 implements MigrationInterface {
  name = 'CreateSupplierOffers1782000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "supplier_offers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "provider" varchar(32) NOT NULL,
        "providerOfferId" varchar(256) NOT NULL,
        "origin" varchar(3) NOT NULL,
        "destination" varchar(3) NOT NULL,
        "departureTime" timestamptz NOT NULL,
        "airlineCode" varchar(8) NOT NULL,
        "flightNumber" varchar(32) NOT NULL,
        "priceCents" integer NOT NULL,
        "currency" varchar(3) NOT NULL,
        "rawOffer" jsonb NOT NULL,
        "expiresAt" timestamptz NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_supplier_offers_expires_at" ON "supplier_offers" ("expiresAt")`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "supplierOfferId" uuid REFERENCES "supplier_offers"("id") ON DELETE RESTRICT`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_bookings_supplier_offer" ON "bookings" ("supplierOfferId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_bookings_supplier_offer"`);
    await queryRunner.query(`ALTER TABLE "bookings" DROP COLUMN IF EXISTS "supplierOfferId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_supplier_offers_expires_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "supplier_offers"`);
  }
}

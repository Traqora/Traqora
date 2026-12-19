import { MigrationInterface, QueryRunner } from "typeorm";

export class AddDeletionRequestProcessedAt1784000000001 implements MigrationInterface {
  name = "AddDeletionRequestProcessedAt1784000000001";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "account_deletion_requests" ADD COLUMN IF NOT EXISTS "processedAt" timestamptz`);
    await queryRunner.query(`UPDATE "account_deletion_requests" SET "processedAt" = "requestedAt" WHERE "status" IN ('completed', 'cancelled') AND "processedAt" IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "account_deletion_requests" DROP COLUMN IF EXISTS "processedAt"`);
  }
}
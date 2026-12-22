import { MigrationInterface, QueryRunner } from "typeorm";

export class AddEmailVerification1784000000000 implements MigrationInterface {
  name = "AddEmailVerification1784000000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "emailVerified" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "pendingEmail" varchar(320)`);
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "emailVerificationTokenHash" varchar(64)`);
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "emailVerificationExpiresAt" timestamptz`);
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "emailVerificationAttempts" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "emailVerificationRequestedAt" timestamptz`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "emailVerificationExpiresAt"`);
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "emailVerificationTokenHash"`);
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "pendingEmail"`);
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "emailVerified"`);
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "emailVerificationAttempts"`);
    await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN IF EXISTS "emailVerificationRequestedAt"`);
  }
}
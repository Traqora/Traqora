import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateSecurityAuditLogs1784000000003 implements MigrationInterface {
  name = "CreateSecurityAuditLogs1784000000003";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DO $$ BEGIN CREATE TYPE "security_audit_logs_actorType_enum" AS ENUM ('user', 'admin', 'system', 'anonymous'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await queryRunner.query(`DO $$ BEGIN CREATE TYPE "security_audit_logs_action_enum" AS ENUM ('login_success', 'login_failure', 'logout', 'password_change', 'password_reset_request', 'mfa_enabled', 'mfa_disabled', 'mfa_verification_success', 'mfa_verification_failure', 'account_locked', 'account_unlocked', 'profile_update', 'email_change', 'phone_change', 'address_change', 'payment_method_added', 'payment_method_removed', 'booking_created', 'booking_modified', 'booking_cancelled', 'payment_processed', 'refund_processed', 'data_export_request', 'data_access_request', 'account_deletion_request', 'account_recovery_success', 'account_recovery_failure', 'wallet_binding_conflict', 'account_created', 'mfa_backup_codes_regenerated', 'consent_given', 'consent_revoked', 'api_key_created', 'api_key_revoked', 'suspicious_activity_detected'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await queryRunner.query(`ALTER TYPE "security_audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'account_recovery_success'`);
    await queryRunner.query(`ALTER TYPE "security_audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'account_recovery_failure'`);
    await queryRunner.query(`ALTER TYPE "security_audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'wallet_binding_conflict'`);
    await queryRunner.query(`ALTER TYPE "security_audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'account_created'`);
    await queryRunner.query(`ALTER TYPE "security_audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'mfa_backup_codes_regenerated'`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "security_audit_logs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "userId" varchar(128), "userEmail" varchar(128), "adminId" varchar(128), "adminEmail" varchar(128),
      "actorType" "security_audit_logs_actorType_enum" NOT NULL,
      "action" "security_audit_logs_action_enum" NOT NULL,
      "resource" varchar(64), "resourceId" varchar(128), "details" text, "metadata" jsonb,
      "ipAddress" varchar(64) NOT NULL DEFAULT 'unknown', "userAgent" varchar(256),
      "sessionId" varchar(128), "countryCode" varchar(8), "previousLogHash" varchar(128),
      "logHash" varchar(128) NOT NULL, "isArchived" boolean NOT NULL DEFAULT false,
      "archivedAt" timestamptz, "isFlagged" boolean NOT NULL DEFAULT false,
      "flagReason" varchar(64), "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_userId" ON "security_audit_logs" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_adminId" ON "security_audit_logs" ("adminId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_actorType" ON "security_audit_logs" ("actorType")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_action" ON "security_audit_logs" ("action")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_previousLogHash" ON "security_audit_logs" ("previousLogHash")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_security_audit_logs_createdAt" ON "security_audit_logs" ("createdAt")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "security_audit_logs"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "security_audit_logs_action_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "security_audit_logs_actorType_enum"`);
  }
}
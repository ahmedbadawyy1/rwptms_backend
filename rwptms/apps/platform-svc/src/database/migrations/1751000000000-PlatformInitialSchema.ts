import { MigrationInterface, QueryRunner } from 'typeorm';

export class PlatformInitialSchema1751000000000 implements MigrationInterface {
  name = 'PlatformInitialSchema1751000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "platform_operators" (
        "id"                    UUID NOT NULL DEFAULT gen_random_uuid(),
        "email"                 VARCHAR(255) NOT NULL,
        "password_hash"         VARCHAR NOT NULL,
        "first_name"            VARCHAR(255) NOT NULL,
        "last_name"             VARCHAR(255) NOT NULL,
        "role"                  VARCHAR(30) NOT NULL DEFAULT 'platform_support',
        "status"                VARCHAR(20) NOT NULL DEFAULT 'active',
        "mfa_enabled"           BOOLEAN NOT NULL DEFAULT false,
        "mfa_secret"            VARCHAR,
        "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
        "locked_until"          TIMESTAMPTZ,
        "last_login_at"         TIMESTAMPTZ,
        "created_at"            TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at"            TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_operators" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_operators_email" UNIQUE ("email"),
        CONSTRAINT "chk_platform_operators_role" CHECK ("role" IN ('platform_admin', 'platform_support')),
        CONSTRAINT "chk_platform_operators_status" CHECK ("status" IN ('active', 'suspended'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "platform_refresh_tokens" (
        "id"           UUID NOT NULL DEFAULT gen_random_uuid(),
        "operator_id"  UUID NOT NULL,
        "token_hash"   VARCHAR NOT NULL,
        "expires_at"   TIMESTAMPTZ NOT NULL,
        "revoked_at"   TIMESTAMPTZ,
        "ip_address"   VARCHAR(45),
        "user_agent"   TEXT,
        "created_at"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_refresh_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_refresh_tokens_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_platform_refresh_tokens_operator"
          FOREIGN KEY ("operator_id") REFERENCES "platform_operators"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_platform_refresh_tokens_operator"
        ON "platform_refresh_tokens"("operator_id")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "platform_audit_events" (
        "id"            UUID NOT NULL DEFAULT gen_random_uuid(),
        "operator_id"   UUID NOT NULL,
        "operator_email" VARCHAR(255) NOT NULL,
        "action"        VARCHAR(100) NOT NULL,
        "target_org_id" UUID,
        "resource_type" VARCHAR(100),
        "resource_id"   VARCHAR(255),
        "old_values"    JSONB,
        "new_values"    JSONB,
        "ip_address"    VARCHAR(45),
        "user_agent"    TEXT,
        "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_audit_events" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_platform_audit_events_operator"
        ON "platform_audit_events"("operator_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_platform_audit_events_target_org"
        ON "platform_audit_events"("target_org_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_platform_audit_events_created_at"
        ON "platform_audit_events"("created_at" DESC)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "platform_audit_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "platform_refresh_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "platform_operators"`);
  }
}

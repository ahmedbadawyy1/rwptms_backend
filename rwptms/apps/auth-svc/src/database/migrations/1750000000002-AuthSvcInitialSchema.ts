import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'AuthSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth_users (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email           VARCHAR NOT NULL UNIQUE,
        password_hash   VARCHAR NOT NULL,
        status          VARCHAR(20) NOT NULL DEFAULT 'invited',
        mfa_enabled     BOOLEAN NOT NULL DEFAULT false,
        mfa_secret      VARCHAR,
        failed_login_attempts INT NOT NULL DEFAULT 0,
        locked_until    TIMESTAMPTZ,
        last_login_at   TIMESTAMPTZ,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        token_hash  VARCHAR NOT NULL UNIQUE,
        expires_at  TIMESTAMPTZ NOT NULL,
        revoked_at  TIMESTAMPTZ,
        ip_address  VARCHAR(45),
        user_agent  TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS mfa_secrets (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          UUID NOT NULL UNIQUE REFERENCES auth_users(id) ON DELETE CASCADE,
        encrypted_secret VARCHAR NOT NULL,
        backup_codes     JSONB NOT NULL DEFAULT '[]',
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        token_hash  VARCHAR NOT NULL UNIQUE,
        expires_at  TIMESTAMPTZ NOT NULL,
        used_at     TIMESTAMPTZ,
        ip_address  VARCHAR(45),
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS invitation_tokens (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash  VARCHAR NOT NULL UNIQUE,
        org_id      VARCHAR NOT NULL,
        email       VARCHAR NOT NULL,
        role        VARCHAR(20) NOT NULL,
        expires_at  TIMESTAMPTZ NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS invitation_tokens CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS password_reset_tokens CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS mfa_secrets CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS refresh_tokens CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS auth_users CASCADE`);
  }
}

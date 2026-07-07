import { MigrationInterface, QueryRunner } from 'typeorm';

export class IntegrationsSchema1751600000000 implements MigrationInterface {
  name = 'IntegrationsSchema1751600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_api_keys (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id       UUID NOT NULL,
        name         VARCHAR(120) NOT NULL,
        key_prefix   VARCHAR(24) NOT NULL,
        secret_hash  VARCHAR(128) NOT NULL,
        scopes       TEXT[] NOT NULL DEFAULT '{}',
        expires_at   TIMESTAMPTZ,
        last_used_at TIMESTAMPTZ,
        created_by   UUID,
        revoked_at   TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_org_api_keys_org_prefix
        ON org_api_keys (org_id, key_prefix)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS oauth_clients (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id              UUID NOT NULL,
        name                VARCHAR(120) NOT NULL,
        client_id           VARCHAR(64) NOT NULL UNIQUE,
        client_secret_hash  VARCHAR(128),
        redirect_uris       TEXT[] NOT NULL DEFAULT '{}',
        scopes              TEXT[] NOT NULL DEFAULT '{}',
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
        id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code                    VARCHAR(128) NOT NULL UNIQUE,
        client_id               VARCHAR(64) NOT NULL,
        user_id                 UUID NOT NULL,
        org_id                  UUID NOT NULL,
        code_challenge          VARCHAR(256) NOT NULL,
        code_challenge_method   VARCHAR(10) NOT NULL DEFAULT 'S256',
        scopes                  TEXT[] NOT NULL DEFAULT '{}',
        redirect_uri            VARCHAR(512) NOT NULL,
        expires_at              TIMESTAMPTZ NOT NULL,
        used_at                 TIMESTAMPTZ,
        created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS oauth_authorization_codes`);
    await queryRunner.query(`DROP TABLE IF EXISTS oauth_clients`);
    await queryRunner.query(`DROP TABLE IF EXISTS org_api_keys`);
  }
}

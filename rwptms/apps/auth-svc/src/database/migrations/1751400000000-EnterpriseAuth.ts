import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnterpriseAuth1751400000000 implements MigrationInterface {
  name = 'EnterpriseAuth1751400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "idp_connections" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "org_id" uuid NOT NULL,
        "protocol" varchar(10) NOT NULL DEFAULT 'oidc',
        "enabled" boolean NOT NULL DEFAULT false,
        "issuer_url" varchar(512),
        "client_id" varchar(255),
        "client_secret_enc" text,
        "metadata_url" varchar(512),
        "entity_id" varchar(512),
        "acs_url" varchar(512),
        "certificate" text,
        "group_mapping" jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_idp_connections_org_id"
      ON "idp_connections" ("org_id")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "scim_tokens" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "org_id" uuid NOT NULL,
        "token_hash" varchar(128) NOT NULL,
        "token_prefix" varchar(12) NOT NULL,
        "active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_scim_tokens_org_id"
      ON "scim_tokens" ("org_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "scim_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "idp_connections"`);
  }
}

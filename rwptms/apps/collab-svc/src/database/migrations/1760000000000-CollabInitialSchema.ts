import { MigrationInterface, QueryRunner } from 'typeorm';

export class CollabInitialSchema1760000000000 implements MigrationInterface {
  name = 'CollabInitialSchema1760000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "whiteboards" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "created_by" varchar(128) NOT NULL,
        "storage_key" varchar(1024),
        "snapshot_json" text,
        "expires_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "last_updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_whiteboards_meeting" ON "whiteboards" ("meeting_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_whiteboards_expires" ON "whiteboards" ("expires_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "live_docs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL UNIQUE,
        "organization_id" uuid NOT NULL,
        "title" varchar(255) NOT NULL DEFAULT 'Meeting notes',
        "created_by" varchar(128),
        "content_md" text,
        "expires_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "idx_live_docs_meeting" ON "live_docs" ("meeting_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "live_docs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "whiteboards"`);
  }
}

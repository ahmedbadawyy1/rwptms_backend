import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingRecurrence1764000000000 implements MigrationInterface {
  name = 'MeetingRecurrence1764000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "meetings"
        ADD COLUMN IF NOT EXISTS "recurrence_rule" jsonb NULL,
        ADD COLUMN IF NOT EXISTS "series_id" uuid NULL,
        ADD COLUMN IF NOT EXISTS "occurrence_index" int NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "meetings"
        ALTER COLUMN "join_token" DROP NOT NULL
    `);

    // Drop legacy unique constraints/indexes on join_token (name varies by migration history).
    await queryRunner.query(`
      DO $$
      DECLARE
        r RECORD;
      BEGIN
        FOR r IN
          SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON c.conrelid = t.oid
          WHERE t.relname = 'meetings'
            AND c.contype = 'u'
            AND pg_get_constraintdef(c.oid) ILIKE '%join_token%'
        LOOP
          EXECUTE format('ALTER TABLE meetings DROP CONSTRAINT IF EXISTS %I', r.conname);
        END LOOP;

        FOR r IN
          SELECT i.relname AS index_name
          FROM pg_index x
          JOIN pg_class t ON t.oid = x.indrelid
          JOIN pg_class i ON i.oid = x.indexrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (x.indkey)
          WHERE t.relname = 'meetings'
            AND a.attname = 'join_token'
            AND x.indisunique
            AND NOT x.indisprimary
        LOOP
          EXECUTE format('DROP INDEX IF EXISTS %I', r.index_name);
        END LOOP;
      END $$;
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_meetings_join_token"
      ON "meetings" ("join_token")
      WHERE "join_token" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meetings_series_starts"
      ON "meetings" ("series_id", "starts_at")
      WHERE "series_id" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_meetings_series_starts"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_meetings_join_token"`);

    await queryRunner.query(`
      UPDATE "meetings"
      SET "join_token" = encode(gen_random_bytes(24), 'hex')
      WHERE "join_token" IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "meetings"
        ALTER COLUMN "join_token" SET NOT NULL
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "meetings_join_token_key"
      ON "meetings" ("join_token")
    `);

    await queryRunner.query(`
      ALTER TABLE "meetings"
        DROP COLUMN IF EXISTS "occurrence_index",
        DROP COLUMN IF EXISTS "series_id",
        DROP COLUMN IF EXISTS "recurrence_rule"
    `);
  }
}

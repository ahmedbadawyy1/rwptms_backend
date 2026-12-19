import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingTranscriptsAndMinutes1765500000000
  implements MigrationInterface
{
  name = 'MeetingTranscriptsAndMinutes1765500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_transcript_segments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NULL,
        "speaker_identity" varchar(255) NOT NULL,
        "speaker_name" varchar(255) NULL,
        "start_ms" int NOT NULL,
        "end_ms" int NOT NULL,
        "language" varchar(16) NOT NULL DEFAULT 'en',
        "text" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_transcript_meeting_start"
      ON "meeting_transcript_segments" ("meeting_id", "start_ms")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_transcript_org_meeting"
      ON "meeting_transcript_segments" ("organization_id", "meeting_id")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_minutes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL UNIQUE REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "summary" text NULL,
        "decisions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "action_items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "failure_reason" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_minutes_org"
      ON "meeting_minutes" ("organization_id", "created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_meeting_minutes_org"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_minutes"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_meeting_transcript_org_meeting"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_meeting_transcript_meeting_start"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_transcript_segments"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingRecordingAndModeration1763000000000
  implements MigrationInterface
{
  name = 'MeetingRecordingAndModeration1763000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_recording" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "egress_id" varchar(128) NOT NULL UNIQUE,
        "status" varchar(32) NOT NULL,
        "storage_key" text NULL,
        "mime_type" varchar(128) NULL,
        "size_bytes" bigint NULL,
        "duration_sec" int NULL,
        "started_by_user_id" uuid NOT NULL,
        "started_at" timestamptz NOT NULL,
        "stopped_at" timestamptz NULL,
        "completed_at" timestamptz NULL,
        "failure_reason" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_recording_sessions_meeting"
      ON "meeting_recording" ("meeting_id", "started_at")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_moderation_event" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "actor_user_id" uuid NULL,
        "target_participant_id" uuid NULL,
        "action" varchar(64) NOT NULL,
        "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "occurred_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_moderation_meeting"
      ON "meeting_moderation_event" ("meeting_id", "occurred_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_meeting_moderation_meeting"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_moderation_event"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_meeting_recording_sessions_meeting"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_recording"`);
  }
}

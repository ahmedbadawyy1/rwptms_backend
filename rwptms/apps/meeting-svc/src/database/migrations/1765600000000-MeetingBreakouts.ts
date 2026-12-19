import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingBreakouts1765600000000 implements MigrationInterface {
  name = 'MeetingBreakouts1765600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_breakout_sessions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'draft',
        "room_count" int NOT NULL,
        "assignment_mode" varchar(16) NOT NULL,
        "duration_sec" int NULL,
        "warning_sec" int NULL,
        "opened_at" timestamptz NULL,
        "closes_at" timestamptz NULL,
        "warning_sent_at" timestamptz NULL,
        "closed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_breakout_sessions_meeting"
      ON "meeting_breakout_sessions" ("meeting_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_breakout_sessions_open"
      ON "meeting_breakout_sessions" ("meeting_id", "status")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_breakout_assignments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "session_id" uuid NOT NULL REFERENCES "meeting_breakout_sessions"("id") ON DELETE CASCADE,
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NOT NULL,
        "room_index" int NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_meeting_breakout_assign_session_participant"
      ON "meeting_breakout_assignments" ("session_id", "participant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_breakout_assign_meeting"
      ON "meeting_breakout_assignments" ("meeting_id", "participant_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS "meeting_breakout_assignments"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "meeting_breakout_sessions"`,
    );
  }
}

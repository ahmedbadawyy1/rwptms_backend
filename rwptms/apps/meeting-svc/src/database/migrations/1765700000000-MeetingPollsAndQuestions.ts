import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingPollsAndQuestions1765700000000
  implements MigrationInterface
{
  name = 'MeetingPollsAndQuestions1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_polls" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "prompt" varchar(500) NOT NULL,
        "choice_type" varchar(16) NOT NULL,
        "anonymous" boolean NOT NULL DEFAULT false,
        "share_results" boolean NOT NULL DEFAULT false,
        "status" varchar(16) NOT NULL DEFAULT 'draft',
        "options" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_by_participant_id" uuid NULL,
        "launched_at" timestamptz NULL,
        "closed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_polls_meeting"
      ON "meeting_polls" ("meeting_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_polls_status"
      ON "meeting_polls" ("meeting_id", "status")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_poll_votes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "poll_id" uuid NOT NULL REFERENCES "meeting_polls"("id") ON DELETE CASCADE,
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NOT NULL,
        "option_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_meeting_poll_votes_unique"
      ON "meeting_poll_votes" ("poll_id", "participant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_poll_votes_meeting"
      ON "meeting_poll_votes" ("meeting_id", "poll_id")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_questions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NOT NULL,
        "body" varchar(1000) NOT NULL,
        "anonymous" boolean NOT NULL DEFAULT false,
        "status" varchar(16) NOT NULL DEFAULT 'open',
        "answer" text NULL,
        "answered_by_participant_id" uuid NULL,
        "upvote_count" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_questions_meeting"
      ON "meeting_questions" ("meeting_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_questions_status"
      ON "meeting_questions" ("meeting_id", "status")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_question_votes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "question_id" uuid NOT NULL REFERENCES "meeting_questions"("id") ON DELETE CASCADE,
        "meeting_id" uuid NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_meeting_question_votes_unique"
      ON "meeting_question_votes" ("question_id", "participant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_question_votes_meeting"
      ON "meeting_question_votes" ("meeting_id", "question_id")
    `);
    await queryRunner.query(`
      ALTER TABLE "meeting_minutes"
      ADD COLUMN IF NOT EXISTS "polls" jsonb NOT NULL DEFAULT '[]'::jsonb
    `);
    await queryRunner.query(`
      ALTER TABLE "meeting_minutes"
      ADD COLUMN IF NOT EXISTS "questions" jsonb NOT NULL DEFAULT '[]'::jsonb
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "meeting_minutes" DROP COLUMN IF EXISTS "questions"`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_minutes" DROP COLUMN IF EXISTS "polls"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_question_votes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_questions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_poll_votes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_polls"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingBans1765400000000 implements MigrationInterface {
  name = 'MeetingBans1765400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_bans" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "participant_id" uuid NOT NULL,
        "user_id" uuid NULL,
        "taskio_identity_id" uuid NULL,
        "identity" varchar(255) NULL,
        "email" varchar(255) NULL,
        "external_provider" varchar(20) NULL,
        "external_subject_id" varchar(255) NULL,
        "identities" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "banned_by_user_id" uuid NULL,
        "banned_by_participant_id" uuid NULL,
        "lifted_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_bans_meeting"
      ON "meeting_bans" ("meeting_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_bans_active"
      ON "meeting_bans" ("meeting_id", "lifted_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_meeting_bans_active"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_meeting_bans_meeting"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_bans"`);
  }
}

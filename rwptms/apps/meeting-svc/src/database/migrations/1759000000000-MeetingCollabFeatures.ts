import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingCollabFeatures1759000000000 implements MigrationInterface {
  name = 'MeetingCollabFeatures1759000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "meetings"
      ADD COLUMN IF NOT EXISTS "whiteboard_id" uuid
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_chat_audit_log" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "sender_user_id" uuid,
        "guest_display_name" varchar(255),
        "body" text NOT NULL,
        "message_type" varchar(32) NOT NULL DEFAULT 'text',
        "sent_at" TIMESTAMPTZ NOT NULL,
        "purge_at" TIMESTAMPTZ NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_chat_audit_purge" ON "meeting_chat_audit_log" ("purge_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_chat_audit_meeting" ON "meeting_chat_audit_log" ("meeting_id", "sent_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_recording_event" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "actor_user_id" uuid,
        "actor_participant_id" uuid,
        "event_type" varchar(32) NOT NULL,
        "occurred_at" TIMESTAMPTZ NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_recording_meeting" ON "meeting_recording_event" ("meeting_id", "occurred_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_engagement_event" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "participant_id" uuid,
        "user_id" uuid,
        "event_type" varchar(32) NOT NULL,
        "emoji" varchar(16),
        "occurred_at" TIMESTAMPTZ NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_engagement_meeting" ON "meeting_engagement_event" ("meeting_id", "occurred_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "meeting_attachment" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "meeting_id" uuid NOT NULL,
        "uploaded_by_user_id" uuid,
        "uploaded_by_participant_id" uuid,
        "file_name" varchar(512) NOT NULL,
        "mime_type" varchar(128) NOT NULL,
        "size_bytes" int NOT NULL,
        "storage_key" varchar(1024) NOT NULL,
        "scan_status" varchar(32) NOT NULL DEFAULT 'pending',
        "uploaded_at" TIMESTAMPTZ NOT NULL,
        "expires_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_attachment_meeting" ON "meeting_attachment" ("meeting_id", "uploaded_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_meeting_attachment_expires" ON "meeting_attachment" ("expires_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_attachment"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_engagement_event"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_recording_event"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "meeting_chat_audit_log"`);
    await queryRunner.query(
      `ALTER TABLE "meetings" DROP COLUMN IF EXISTS "whiteboard_id"`,
    );
  }
}

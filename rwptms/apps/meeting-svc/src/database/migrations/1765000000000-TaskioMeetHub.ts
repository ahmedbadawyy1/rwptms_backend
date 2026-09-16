import { MigrationInterface, QueryRunner } from 'typeorm';

export class TaskioMeetHub1765000000000 implements MigrationInterface {
  name = 'TaskioMeetHub1765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
        ADD COLUMN IF NOT EXISTS meeting_code VARCHAR(16),
        ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'scheduled';
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_meetings_meeting_code
        ON meetings (meeting_code)
        WHERE meeting_code IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_meet_policies (
        organization_id UUID PRIMARY KEY,
        meet_enabled BOOLEAN NOT NULL DEFAULT true,
        allow_instant_meetings BOOLEAN NOT NULL DEFAULT true,
        allow_public_guest_join BOOLEAN NOT NULL DEFAULT true,
        allow_open_links_without_passcode BOOLEAN NOT NULL DEFAULT true,
        default_passcode_enabled BOOLEAN NOT NULL DEFAULT false,
        default_waiting_room_enabled BOOLEAN NOT NULL DEFAULT false,
        allow_guest_chat BOOLEAN NOT NULL DEFAULT true,
        allow_guest_attachments BOOLEAN NOT NULL DEFAULT true,
        allow_cloud_recording BOOLEAN NOT NULL DEFAULT true,
        allow_whiteboard BOOLEAN NOT NULL DEFAULT true,
        allow_live_notes BOOLEAN NOT NULL DEFAULT true,
        max_concurrent_live_meetings INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS org_meet_policies;`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_meetings_meeting_code;`);
    await queryRunner.query(`
      ALTER TABLE meetings
        DROP COLUMN IF EXISTS meeting_code,
        DROP COLUMN IF EXISTS kind;
    `);
  }
}

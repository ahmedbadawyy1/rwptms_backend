import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'MeetingSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS meetings (
        id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id       UUID NOT NULL,
        host_user_id          UUID NOT NULL,
        title                 VARCHAR(255) NOT NULL,
        description           TEXT,
        starts_at             TIMESTAMPTZ NOT NULL,
        ends_at               TIMESTAMPTZ NOT NULL,
        timezone              VARCHAR(64) NOT NULL DEFAULT 'UTC',
        status                VARCHAR(20) NOT NULL DEFAULT 'scheduled',
        livekit_room          VARCHAR(120) NOT NULL UNIQUE,
        join_token            VARCHAR(64) NOT NULL UNIQUE,
        passcode_hash         VARCHAR(128),
        passcode_enabled      BOOLEAN NOT NULL DEFAULT true,
        reminder_email_enabled BOOLEAN NOT NULL DEFAULT false,
        reminder_email_sent_at TIMESTAMPTZ,
        settings              JSONB NOT NULL DEFAULT '{}',
        created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
        cancelled_at          TIMESTAMPTZ,
        ended_at              TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_meetings_org_starts
        ON meetings (organization_id, starts_at)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS meeting_participants (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        meeting_id       UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        participant_type VARCHAR(20) NOT NULL,
        user_id          UUID,
        email            VARCHAR(255),
        display_name     VARCHAR(255),
        role             VARCHAR(20) NOT NULL DEFAULT 'attendee',
        rsvp_status      VARCHAR(20) NOT NULL DEFAULT 'pending',
        join_source      VARCHAR(20) NOT NULL DEFAULT 'invited',
        invited_by       UUID,
        invited_at       TIMESTAMPTZ,
        joined_at        TIMESTAMPTZ,
        left_at          TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_meeting_participants_meeting
        ON meeting_participants (meeting_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS meeting_participants CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS meetings CASCADE`);
  }
}

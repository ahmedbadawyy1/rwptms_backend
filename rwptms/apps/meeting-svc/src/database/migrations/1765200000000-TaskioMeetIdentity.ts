import { MigrationInterface, QueryRunner } from 'typeorm';

export class TaskioMeetIdentity1765200000000 implements MigrationInterface {
  name = 'TaskioMeetIdentity1765200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS taskio_identities (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        provider VARCHAR(20) NOT NULL,
        provider_subject VARCHAR(255) NOT NULL,
        email VARCHAR(255),
        display_name VARCHAR(255),
        avatar_url TEXT,
        workspace_user_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_taskio_identities_provider_subject UNIQUE (provider, provider_subject)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_taskio_identities_workspace_user
        ON taskio_identities (workspace_user_id)
        WHERE workspace_user_id IS NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE meetings
        ADD COLUMN IF NOT EXISTS organizer_identity_id UUID,
        ADD COLUMN IF NOT EXISTS access_policy JSONB NOT NULL DEFAULT '{}'::jsonb
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_meetings_organizer_identity
        ON meetings (organizer_identity_id)
        WHERE organizer_identity_id IS NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE meeting_participants
        ADD COLUMN IF NOT EXISTS taskio_identity_id UUID,
        ADD COLUMN IF NOT EXISTS identity_type VARCHAR(32) NOT NULL DEFAULT 'GUEST',
        ADD COLUMN IF NOT EXISTS lifecycle_status VARCHAR(20) NOT NULL DEFAULT 'invited',
        ADD COLUMN IF NOT EXISTS external_provider VARCHAR(20),
        ADD COLUMN IF NOT EXISTS external_subject_id VARCHAR(255),
        ADD COLUMN IF NOT EXISTS avatar_url TEXT
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_meeting_participants_taskio_identity
        ON meeting_participants (taskio_identity_id)
        WHERE taskio_identity_id IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS meeting_invitations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        email VARCHAR(255) NOT NULL,
        invited_by_identity_id UUID NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'attendee',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        invitation_token VARCHAR(64) NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ,
        accepted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_meeting_invitations_meeting
        ON meeting_invitations (meeting_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS meeting_invitations`);
    await queryRunner.query(`
      ALTER TABLE meeting_participants
        DROP COLUMN IF EXISTS avatar_url,
        DROP COLUMN IF EXISTS external_subject_id,
        DROP COLUMN IF EXISTS external_provider,
        DROP COLUMN IF EXISTS lifecycle_status,
        DROP COLUMN IF EXISTS identity_type,
        DROP COLUMN IF EXISTS taskio_identity_id
    `);
    await queryRunner.query(`
      ALTER TABLE meetings
        DROP COLUMN IF EXISTS access_policy,
        DROP COLUMN IF EXISTS organizer_identity_id
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS taskio_identities`);
  }
}

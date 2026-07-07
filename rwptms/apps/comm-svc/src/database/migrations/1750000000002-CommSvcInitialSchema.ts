import { MigrationInterface, QueryRunner } from 'typeorm';

export class CommSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'CommSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS channels (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        name            VARCHAR(80) NOT NULL,
        slug            VARCHAR(80) NOT NULL,
        description     TEXT,
        type            VARCHAR(20) NOT NULL,
        team_id         UUID,
        is_readonly     BOOLEAN NOT NULL DEFAULT false,
        is_archived     BOOLEAN NOT NULL DEFAULT false,
        created_by      UUID NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        ended_at        TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_channels_org_slug
        ON channels (organization_id, slug)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS channel_members (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_id   UUID NOT NULL,
        user_id      UUID NOT NULL,
        role         VARCHAR(20) NOT NULL DEFAULT 'member',
        last_read_at TIMESTAMPTZ,
        is_muted     BOOLEAN NOT NULL DEFAULT false,
        joined_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_members_channel_user
        ON channel_members (channel_id, user_id)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_channel_members_user
        ON channel_members (user_id)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_channel_members_channel
        ON channel_members (channel_id)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_id      UUID NOT NULL,
        user_id         UUID NOT NULL,
        organization_id UUID NOT NULL,
        content         TEXT,
        content_type    VARCHAR(20) NOT NULL DEFAULT 'text',
        parent_id       UUID,
        is_edited       BOOLEAN NOT NULL DEFAULT false,
        is_deleted      BOOLEAN NOT NULL DEFAULT false,
        reactions       JSONB NOT NULL DEFAULT '{}',
        mentions        UUID[],
        is_pinned       BOOLEAN NOT NULL DEFAULT false,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        edited_at       TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_channel_created
        ON messages (channel_id, created_at)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_parent
        ON messages (parent_id)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS message_attachments (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        message_id   UUID NOT NULL,
        file_name    VARCHAR(255) NOT NULL,
        file_size    BIGINT,
        file_type    VARCHAR(100),
        storage_path VARCHAR(500),
        thumbnail    VARCHAR(500),
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS voice_rooms (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_id       UUID NOT NULL,
        organization_id  UUID NOT NULL,
        name             VARCHAR(80) NOT NULL,
        livekit_room     VARCHAR(120) UNIQUE,
        is_active        BOOLEAN NOT NULL DEFAULT true,
        max_participants INT NOT NULL DEFAULT 50,
        created_by       UUID NOT NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
        ended_at         TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS voice_participants (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id          UUID NOT NULL,
        user_id          UUID NOT NULL,
        joined_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        left_at          TIMESTAMPTZ,
        is_muted         BOOLEAN NOT NULL DEFAULT false,
        is_video         BOOLEAN NOT NULL DEFAULT false,
        is_screen_sharing BOOLEAN NOT NULL DEFAULT false
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_voice_participants_room_user
        ON voice_participants (room_id, user_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS voice_participants CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS voice_rooms CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS message_attachments CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS messages CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS channel_members CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS channels CASCADE`);
  }
}

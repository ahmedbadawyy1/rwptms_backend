import { MigrationInterface, QueryRunner } from 'typeorm';

export class NotionSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'NotionSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS pages (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        owner_id        UUID NOT NULL,
        parent_id       UUID,
        title           VARCHAR(255) NOT NULL,
        page_kind       VARCHAR(32) NOT NULL,
        icon            VARCHAR(32),
        sort_order      INT NOT NULL DEFAULT 0,
        metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_archived     BOOLEAN NOT NULL DEFAULT false,
        created_by      UUID NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at      TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_pages_org_owner
        ON pages (organization_id, owner_id)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_pages_parent_sort
        ON pages (parent_id, sort_order)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS blocks (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        page_id         UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        parent_block_id UUID,
        type            VARCHAR(32) NOT NULL,
        content         JSONB NOT NULL DEFAULT '{}'::jsonb,
        sort_order      INT NOT NULL DEFAULT 0,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_blocks_page_parent_sort
        ON blocks (page_id, parent_block_id, sort_order)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS page_share_links (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        page_id     UUID NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,
        share_token VARCHAR(64) NOT NULL,
        is_enabled  BOOLEAN NOT NULL DEFAULT true,
        permission  VARCHAR(16) NOT NULL DEFAULT 'view',
        expires_at  TIMESTAMPTZ,
        created_by  UUID NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_page_share_token
        ON page_share_links (share_token)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS page_collaborators (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        page_id     UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        user_id     UUID NOT NULL,
        permission  VARCHAR(16) NOT NULL,
        invited_by  UUID NOT NULL,
        invited_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_page_collab_unique
        ON page_collaborators (page_id, user_id)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS page_comments (
        id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        page_id           UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        author_id         UUID NOT NULL,
        body              TEXT NOT NULL,
        parent_comment_id UUID,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at        TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_page_comments_page
        ON page_comments (page_id, created_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS page_comments CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS page_collaborators CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS page_share_links CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS blocks CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS pages CASCADE`);
  }
}

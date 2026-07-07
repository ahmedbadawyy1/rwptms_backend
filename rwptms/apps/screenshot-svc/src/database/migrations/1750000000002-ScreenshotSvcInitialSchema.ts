import { MigrationInterface, QueryRunner } from 'typeorm';

export class ScreenshotSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'ScreenshotSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS screenshots (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         UUID NOT NULL,
        work_session_id UUID,
        organization_id UUID NOT NULL,
        status          VARCHAR(20) NOT NULL DEFAULT 'pending',
        storage_path    VARCHAR(512),
        file_size       BIGINT,
        thumbnail_path  VARCHAR(512),
        checksum        VARCHAR(64),
        captured_at     TIMESTAMPTZ NOT NULL,
        uploaded_at     TIMESTAMPTZ,
        retention_days  INT NOT NULL DEFAULT 30,
        expires_at      TIMESTAMPTZ,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_screenshots_user_captured
        ON screenshots (user_id, captured_at)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_screenshots_org_captured
        ON screenshots (organization_id, captured_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS screenshots CASCADE`);
  }
}

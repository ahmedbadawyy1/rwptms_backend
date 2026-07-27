import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductivityPrivacySettings1764200000000
  implements MigrationInterface
{
  name = 'ProductivityPrivacySettings1764200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS productivity_privacy_settings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        mode VARCHAR(20) NOT NULL DEFAULT 'full',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_productivity_privacy_org
        ON productivity_privacy_settings (organization_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS productivity_privacy_settings CASCADE;`,
    );
  }
}

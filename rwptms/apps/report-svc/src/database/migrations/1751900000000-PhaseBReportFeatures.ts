import { MigrationInterface, QueryRunner } from 'typeorm';

export class PhaseBReportFeatures1751900000000 implements MigrationInterface {
  name = 'PhaseBReportFeatures1751900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS saved_views (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        user_id uuid NOT NULL,
        name varchar(120) NOT NULL,
        entity_type varchar(32) NOT NULL,
        filter_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        is_shared boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_saved_views_org_user ON saved_views (organization_id, user_id)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS dashboard_widgets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        user_id uuid NOT NULL,
        layout_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uidx_dashboard_widgets_org_user
      ON dashboard_widgets (organization_id, user_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS saved_views`);
    await queryRunner.query(`DROP TABLE IF EXISTS dashboard_widgets`);
  }
}

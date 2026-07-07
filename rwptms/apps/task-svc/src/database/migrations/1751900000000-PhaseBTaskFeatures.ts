import { MigrationInterface, QueryRunner } from 'typeorm';

export class PhaseBTaskFeatures1751900000000 implements MigrationInterface {
  name = 'PhaseBTaskFeatures1751900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      ADD COLUMN IF NOT EXISTS start_date date,
      ADD COLUMN IF NOT EXISTS recurrence_rule jsonb,
      ADD COLUMN IF NOT EXISTS recurrence_parent_id uuid
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      DROP COLUMN IF EXISTS start_date,
      DROP COLUMN IF EXISTS recurrence_rule,
      DROP COLUMN IF EXISTS recurrence_parent_id
    `);
  }
}

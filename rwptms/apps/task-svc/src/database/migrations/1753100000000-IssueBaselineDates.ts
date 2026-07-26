import { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueBaselineDates1753100000000 implements MigrationInterface {
  name = 'IssueBaselineDates1753100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
        ADD COLUMN IF NOT EXISTS baseline_start_date DATE,
        ADD COLUMN IF NOT EXISTS baseline_due_date DATE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
        DROP COLUMN IF EXISTS baseline_start_date,
        DROP COLUMN IF EXISTS baseline_due_date
    `);
  }
}

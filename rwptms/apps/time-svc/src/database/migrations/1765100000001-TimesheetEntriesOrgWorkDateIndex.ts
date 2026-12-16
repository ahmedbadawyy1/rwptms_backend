import { MigrationInterface, QueryRunner } from 'typeorm';

export class TimesheetEntriesOrgWorkDateIndex1765100000001
  implements MigrationInterface
{
  name = 'TimesheetEntriesOrgWorkDateIndex1765100000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_org_work_date
        ON timesheet_entries (organization_id, work_date)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_timesheet_entries_org_work_date
    `);
  }
}
import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductivityReportsOrgDateIndex1765100000002
  implements MigrationInterface
{
  name = 'ProductivityReportsOrgDateIndex1765100000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_productivity_reports_org_date
        ON productivity_reports (organization_id, report_date)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_productivity_reports_org_date
    `);
  }
}
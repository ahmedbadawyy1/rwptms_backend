import { MigrationInterface, QueryRunner } from 'typeorm';

/** Keep Mon–Fri as the product default for organizations.work_days. */
export class OrgWorkDaysDefaultSunThu1765100000001 implements MigrationInterface {
  name = 'OrgWorkDaysDefaultSunThu1765100000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE organizations
        ALTER COLUMN work_days SET DEFAULT '1,2,3,4,5'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE organizations
        ALTER COLUMN work_days SET DEFAULT '1,2,3,4,5'
    `);
  }
}
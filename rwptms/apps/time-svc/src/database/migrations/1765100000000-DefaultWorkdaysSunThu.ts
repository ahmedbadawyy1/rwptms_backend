import { MigrationInterface, QueryRunner } from 'typeorm';

/** Keep Mon–Fri as the product default (aligned with org work_days). */
export class DefaultWorkdaysSunThu1765100000000 implements MigrationInterface {
  name = 'DefaultWorkdaysSunThu1765100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE shifts
        ALTER COLUMN workdays SET DEFAULT '{1,2,3,4,5}'::smallint[]
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE shifts
        ALTER COLUMN workdays SET DEFAULT '{1,2,3,4,5}'::smallint[]
    `);
  }
}
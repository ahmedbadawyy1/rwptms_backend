import { MigrationInterface, QueryRunner } from 'typeorm';

export class WorklogsUserLoggedDateIndex1765100000000
  implements MigrationInterface
{
  name = 'WorklogsUserLoggedDateIndex1765100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_worklogs_user_logged_date
        ON worklogs (user_id, logged_date)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_worklogs_user_logged_date
    `);
  }
}
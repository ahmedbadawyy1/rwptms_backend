import { MigrationInterface, QueryRunner } from 'typeorm';

export class ScreenshotWindowTitle1751500000000 implements MigrationInterface {
  name = 'ScreenshotWindowTitle1751500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE screenshots
      ADD COLUMN IF NOT EXISTS window_title VARCHAR(500)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE screenshots
      DROP COLUMN IF EXISTS window_title
    `);
  }
}

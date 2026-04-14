import { MigrationInterface, QueryRunner } from 'typeorm';

export class BoardFilterAndUniqMapping1740500000000 implements MigrationInterface {
  name = 'BoardFilterAndUniqMapping1740500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE project_boards
      ADD COLUMN IF NOT EXISTS board_filter jsonb NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE project_boards
      DROP COLUMN IF EXISTS board_filter;
    `);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueResolution1740600000000 implements MigrationInterface {
  name = 'IssueResolution1740600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      ADD COLUMN IF NOT EXISTS resolution VARCHAR(50) NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      DROP COLUMN IF EXISTS resolution;
    `);
  }
}

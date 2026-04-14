import { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueStringRank1740300000000 implements MigrationInterface {
  name = 'IssueStringRank1740300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      ALTER COLUMN rank TYPE VARCHAR(64)
      USING (
        CASE
          WHEN rank IS NULL THEN 'U'
          ELSE LPAD((ROUND(rank * 1000))::BIGINT::TEXT, 24, '0')
        END
      );
    `);
    await queryRunner.query(`
      ALTER TABLE issues
      ALTER COLUMN rank SET DEFAULT 'U';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      ALTER COLUMN rank TYPE DOUBLE PRECISION
      USING (NULLIF(TRIM(rank), '')::DOUBLE PRECISION / 1000.0);
    `);
    await queryRunner.query(`
      ALTER TABLE issues
      ALTER COLUMN rank SET DEFAULT 0;
    `);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueStringRank1740300000000 implements MigrationInterface {
  name = 'IssueStringRank1740300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Only convert if the column is still numeric (legacy DBs).
    // schema:sync creates it as VARCHAR(64) directly, so skip the USING conversion in that case.
    await queryRunner.query(`
      DO $$
      DECLARE col_type text;
      BEGIN
        SELECT data_type INTO col_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'issues' AND column_name = 'rank';

        IF col_type IS NOT NULL AND col_type != 'character varying' THEN
          EXECUTE '
            ALTER TABLE issues
            ALTER COLUMN rank TYPE VARCHAR(64)
            USING (
              CASE
                WHEN rank IS NULL THEN ''U''
                ELSE LPAD((ROUND(rank::DOUBLE PRECISION * 1000))::BIGINT::TEXT, 24, ''0'')
              END
            )
          ';
        END IF;
      END $$;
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

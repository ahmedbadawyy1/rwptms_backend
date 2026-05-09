import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the `workdays` column to `shifts`. Each entry is a day-of-week index
 * (0 = Sunday ... 6 = Saturday). Defaults to Mon-Fri so existing shifts keep
 * their previous behavior.
 *
 * Used by the workforce policy to decide whether `expectedShiftSecs` should be
 * non-zero for a given calendar date, which in turn drives late detection,
 * overtime, and report fairness.
 */
export class ShiftWorkdays1741000000000 implements MigrationInterface {
  name = 'ShiftWorkdays1741000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE shifts
      ADD COLUMN IF NOT EXISTS workdays SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE shifts
      DROP COLUMN IF EXISTS workdays;
    `);
  }
}

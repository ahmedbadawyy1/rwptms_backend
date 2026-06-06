import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Separates manager review notes from the employee-submitted leave reason so
 * manager edits cannot overwrite the original request text.
 */
export class LeaveRequestManagerNote1742000000000 implements MigrationInterface {
  name = 'LeaveRequestManagerNote1742000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE leave_requests
      ADD COLUMN IF NOT EXISTS manager_note TEXT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE leave_requests
      DROP COLUMN IF EXISTS manager_note;
    `);
  }
}

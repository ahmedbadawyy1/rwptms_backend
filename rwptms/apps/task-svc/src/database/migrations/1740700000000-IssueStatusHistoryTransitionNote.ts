import { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueStatusHistoryTransitionNote1740700000000
  implements MigrationInterface
{
  name = 'IssueStatusHistoryTransitionNote1740700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issue_status_history
      ADD COLUMN IF NOT EXISTS transition_note TEXT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issue_status_history
      DROP COLUMN IF EXISTS transition_note;
    `);
  }
}

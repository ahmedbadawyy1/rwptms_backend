import { MigrationInterface, QueryRunner } from 'typeorm';

/** JP-004 — issue activity / audit trail */
export class IssueActivity1739700000000 implements MigrationInterface {
  name = 'IssueActivity1739700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_activity (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        actor_user_id UUID NOT NULL,
        action VARCHAR(64) NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issue_activity_issue ON issue_activity(issue_id, created_at DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS issue_activity CASCADE;`);
  }
}

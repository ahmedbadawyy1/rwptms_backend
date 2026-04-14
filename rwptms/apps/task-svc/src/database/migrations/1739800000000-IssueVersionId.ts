import type { MigrationInterface, QueryRunner } from 'typeorm';

/** JP-074 — fix version / release on issues (references project_versions.id in project-svc). */
export class IssueVersionId1739800000000 implements MigrationInterface {
  name = 'IssueVersionId1739800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE issues
      ADD COLUMN IF NOT EXISTS version_id uuid NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_version ON issues (version_id)
      WHERE version_id IS NOT NULL AND deleted_at IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_issues_version;`);
    await queryRunner.query(
      `ALTER TABLE issues DROP COLUMN IF EXISTS version_id;`,
    );
  }
}

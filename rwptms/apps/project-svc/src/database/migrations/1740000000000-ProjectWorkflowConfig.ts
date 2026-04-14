import type { MigrationInterface, QueryRunner } from 'typeorm';

/** JP-020 — optional workflow JSON; null = use DEFAULT_WORKFLOW_CONFIG_V1 in code. */
export class ProjectWorkflowConfig1740000000000 implements MigrationInterface {
  name = 'ProjectWorkflowConfig1740000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE projects
      ADD COLUMN IF NOT EXISTS workflow_config jsonb NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE projects DROP COLUMN IF EXISTS workflow_config;`,
    );
  }
}

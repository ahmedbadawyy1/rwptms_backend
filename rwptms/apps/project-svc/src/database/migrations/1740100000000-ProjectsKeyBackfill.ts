import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Repair DBs where `projects.key` is still NULL (TypeORM sync vs migration drift).
 * Safe to run multiple times.
 */
export class ProjectsKeyBackfill1740100000000 implements MigrationInterface {
  name = 'ProjectsKeyBackfill1740100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE projects
      SET key = UPPER(RIGHT(REPLACE(id::text, '-', ''), 10))
      WHERE key IS NULL OR trim(key) = '';
    `);

    await queryRunner.query(`
      ALTER TABLE projects ALTER COLUMN key SET NOT NULL;
    `).catch(() => undefined);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_key ON projects(key);
    `);
  }

  public async down(): Promise<void> {
    /* data repair — no down */
  }
}

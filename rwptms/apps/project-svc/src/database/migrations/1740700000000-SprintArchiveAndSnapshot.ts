import { MigrationInterface, QueryRunner } from 'typeorm';

export class SprintArchiveAndSnapshot1740700000000 implements MigrationInterface {
  name = 'SprintArchiveAndSnapshot1740700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE sprints
      ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false;
    `);
    await queryRunner.query(`
      ALTER TABLE sprints
      ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS sprint_snapshots (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        sprint_id UUID NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
        project_id UUID NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_sprint_snapshots_sprint ON sprint_snapshots(sprint_id, created_at DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS sprint_snapshots;`);
    await queryRunner.query(`ALTER TABLE sprints DROP COLUMN IF EXISTS archived_at;`);
    await queryRunner.query(`ALTER TABLE sprints DROP COLUMN IF EXISTS is_archived;`);
  }
}

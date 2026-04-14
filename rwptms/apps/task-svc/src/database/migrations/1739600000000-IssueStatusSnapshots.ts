import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * §8 CFD — daily status counts per project for cumulative flow diagrams.
 */
export class IssueStatusSnapshots1739600000000 implements MigrationInterface {
  name = 'IssueStatusSnapshots1739600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_status_snapshots (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL,
        status VARCHAR(50) NOT NULL,
        count INT NOT NULL,
        snapshot_date DATE NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_issue_status_snapshots_proj_st_date UNIQUE (project_id, status, snapshot_date)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issue_status_snapshots_proj_date
      ON issue_status_snapshots(project_id, snapshot_date);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS issue_status_snapshots CASCADE;`);
  }
}

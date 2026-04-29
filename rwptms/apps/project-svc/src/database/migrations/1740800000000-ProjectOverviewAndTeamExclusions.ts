import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProjectOverviewAndTeamExclusions1740800000000
  implements MigrationInterface
{
  name = 'ProjectOverviewAndTeamExclusions1740800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS start_date DATE;
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS target_date DATE;
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_team_member_exclusions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        team_id UUID NOT NULL,
        user_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_project_team_member_exclusions UNIQUE (project_id, team_id, user_id)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_project_team_member_exclusions_project
      ON project_team_member_exclusions(project_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_project_team_member_exclusions_team_user
      ON project_team_member_exclusions(team_id, user_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS project_team_member_exclusions;
    `);
    await queryRunner.query(`
      ALTER TABLE projects DROP COLUMN IF EXISTS estimated_hours;
    `);
    await queryRunner.query(`
      ALTER TABLE projects DROP COLUMN IF EXISTS target_date;
    `);
    await queryRunner.query(`
      ALTER TABLE projects DROP COLUMN IF EXISTS start_date;
    `);
  }
}

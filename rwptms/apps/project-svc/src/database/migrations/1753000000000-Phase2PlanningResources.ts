import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase2PlanningResources1753000000000 implements MigrationInterface {
  name = 'Phase2PlanningResources1753000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_milestones (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(200) NOT NULL,
        description TEXT,
        target_date DATE,
        status VARCHAR(30) NOT NULL DEFAULT 'planned',
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_project_milestones_project ON project_milestones (project_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_project_milestones_org ON project_milestones (organization_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_risks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title VARCHAR(300) NOT NULL,
        description TEXT,
        probability VARCHAR(20) NOT NULL DEFAULT 'medium',
        impact VARCHAR(20) NOT NULL DEFAULT 'medium',
        status VARCHAR(30) NOT NULL DEFAULT 'open',
        owner_user_id UUID,
        mitigation TEXT,
        related_issue_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_project_risks_project ON project_risks (project_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_project_risks_org ON project_risks (organization_id)`,
    );

    await queryRunner.query(`
      ALTER TABLE project_versions
        ADD COLUMN IF NOT EXISTS start_date DATE,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS project_risks`);
    await queryRunner.query(`DROP TABLE IF EXISTS project_milestones`);
    await queryRunner.query(
      `ALTER TABLE project_versions DROP COLUMN IF EXISTS start_date`,
    );
    await queryRunner.query(
      `ALTER TABLE project_versions DROP COLUMN IF EXISTS updated_at`,
    );
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * §15 — project-svc schema: projects (15.1), sprints (15.2), boards, versions, labels, key sequences.
 * Migrates legacy `projects` / `project_members` columns when present.
 */
export class ProjectSpec151739300000000 implements MigrationInterface {
  name = 'ProjectSpec151739300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_key_sequences (
        project_id UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        last_issue_number INT NOT NULL DEFAULT 0
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS sprints (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        goal TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'created',
        start_date DATE,
        end_date DATE,
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        velocity INT,
        capacity INT,
        created_by UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_sprints_project ON sprints(project_id, status);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_boards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        type VARCHAR(20) NOT NULL DEFAULT 'scrum',
        columns JSONB NOT NULL DEFAULT '[]'::jsonb,
        swimlane_type VARCHAR(50),
        wip_limits JSONB
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_versions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        description TEXT,
        release_date DATE,
        status VARCHAR(30) NOT NULL DEFAULT 'unreleased',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_labels (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        color VARCHAR(7),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_project_label_name UNIQUE (project_id, name)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_project_labels_project ON project_labels(project_id);
    `);

    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS key VARCHAR(10);
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS type VARCHAR(20) DEFAULT 'scrum';
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_id UUID;
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS icon_url VARCHAR(500);
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT false;
    `);
    await queryRunner.query(`
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_by UUID;
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'owner_id'
        ) THEN
          UPDATE projects SET created_by = owner_id::uuid WHERE created_by IS NULL AND owner_id IS NOT NULL;
          UPDATE projects SET lead_id = owner_id::uuid WHERE lead_id IS NULL AND owner_id IS NOT NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      UPDATE projects SET created_by = id WHERE created_by IS NULL;
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'is_archived'
        ) THEN
          UPDATE projects SET status = 'archived'
          WHERE is_archived = true AND (status IS NULL OR status::text = 'active');
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      UPDATE projects SET key = UPPER(RIGHT(REPLACE(id::text, '-', ''), 10)) WHERE key IS NULL;
    `);

    await queryRunner.query(`
      ALTER TABLE projects ALTER COLUMN key SET NOT NULL;
    `);
    await queryRunner.query(`
      ALTER TABLE projects ALTER COLUMN created_by SET NOT NULL;
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_key ON projects(key);
    `);

    await queryRunner.query(`
      INSERT INTO project_key_sequences (project_id, last_issue_number)
      SELECT id, 0 FROM projects
      ON CONFLICT (project_id) DO NOTHING;
    `);

    await queryRunner.query(`
      INSERT INTO project_boards (project_id, type, columns)
      SELECT p.id, COALESCE(p.type, 'scrum'), '[]'::jsonb
      FROM projects p
      WHERE NOT EXISTS (SELECT 1 FROM project_boards b WHERE b.project_id = p.id);
    `);

    await queryRunner.query(`
      UPDATE project_members SET role = 'admin' WHERE role = 'owner';
    `);
    await queryRunner.query(`
      UPDATE project_members SET role = 'developer' WHERE role = 'contributor';
    `);

    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS owner_id;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS is_archived;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS start_date;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS target_date;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS completed_at;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS estimated_hours;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS project_labels CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS project_versions CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS project_boards CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS sprints CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS project_key_sequences CASCADE;`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_projects_key;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS key;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS type;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS lead_id;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS icon_url;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS is_private;`);
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS created_by;`);
  }
}

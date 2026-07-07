import { MigrationInterface, QueryRunner } from 'typeorm';

export class PhaseBProjectFeatures1751900000000 implements MigrationInterface {
  name = 'PhaseBProjectFeatures1751900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_field_definitions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id uuid NOT NULL,
        organization_id uuid NOT NULL,
        field_key varchar(64) NOT NULL,
        label varchar(120) NOT NULL,
        type varchar(32) NOT NULL,
        options jsonb NOT NULL DEFAULT '[]'::jsonb,
        required boolean NOT NULL DEFAULT false,
        position int NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uidx_project_field_defs
      ON project_field_definitions (project_id, field_key)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS project_templates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        slug varchar(120) NOT NULL UNIQUE,
        name varchar(200) NOT NULL,
        description text,
        default_columns jsonb NOT NULL DEFAULT '[]'::jsonb,
        default_issue_types jsonb NOT NULL DEFAULT '[]'::jsonb,
        wiki_page_tree jsonb,
        is_builtin boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      INSERT INTO project_templates (slug, name, description, default_columns, default_issue_types, is_builtin)
      VALUES
        ('software-kanban', 'Software Kanban', 'Default kanban board for engineering teams',
         '[{"name":"Backlog","isDoneCol":false},{"name":"In Progress","isDoneCol":false},{"name":"Done","isDoneCol":true}]'::jsonb,
         '["task","bug","story"]'::jsonb, true),
        ('marketing-campaign', 'Marketing Campaign', 'Campaign tracker with review column',
         '[{"name":"Ideas","isDoneCol":false},{"name":"In Review","isDoneCol":false},{"name":"Published","isDoneCol":true}]'::jsonb,
         '["task","epic"]'::jsonb, true)
      ON CONFLICT (slug) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS project_field_definitions`);
    await queryRunner.query(`DROP TABLE IF EXISTS project_templates`);
  }
}

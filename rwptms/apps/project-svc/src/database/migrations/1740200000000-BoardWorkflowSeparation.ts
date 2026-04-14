import { MigrationInterface, QueryRunner } from 'typeorm';

export class BoardWorkflowSeparation1740200000000 implements MigrationInterface {
  name = 'BoardWorkflowSeparation1740200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS workflows (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(120) NOT NULL,
        is_default BOOLEAN NOT NULL DEFAULT false,
        config_v2 JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_workflows_project ON workflows(project_id);
    `);

    await queryRunner.query(`
      ALTER TABLE project_boards
      ADD COLUMN IF NOT EXISTS name VARCHAR(120) NOT NULL DEFAULT 'Default Board';
    `);
    await queryRunner.query(`
      ALTER TABLE project_boards
      ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false;
    `);
    await queryRunner.query(`
      ALTER TABLE project_boards
      ADD COLUMN IF NOT EXISTS workflow_id UUID REFERENCES workflows(id) ON DELETE SET NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_project_boards_project ON project_boards(project_id);
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'UQ_88703d0d3db7f9cb4aeb6514f31'
        ) THEN
          ALTER TABLE project_boards DROP CONSTRAINT "UQ_88703d0d3db7f9cb4aeb6514f31";
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_88703d0d3db7f9cb4aeb6514f3";
    `);

    await queryRunner.query(`
      ALTER TABLE kanban_columns
      ADD COLUMN IF NOT EXISTS board_id UUID NULL REFERENCES project_boards(id) ON DELETE CASCADE;
    `);
    await queryRunner.query(`
      ALTER TABLE kanban_columns
      ADD COLUMN IF NOT EXISTS mapped_status_ids TEXT[] NOT NULL DEFAULT '{}';
    `);
    await queryRunner.query(`
      UPDATE kanban_columns c
      SET board_id = pb.id
      FROM project_boards pb
      WHERE pb.project_id = c.project_id
        AND c.board_id IS NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_kanban_columns_board ON kanban_columns(board_id);
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_f30ecf7c01f8428ea4e927be35";
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'UQ_585e0e8bd2f4de4f5fa7f84fdd0'
        ) THEN
          ALTER TABLE kanban_columns DROP CONSTRAINT "UQ_585e0e8bd2f4de4f5fa7f84fdd0";
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      ALTER TABLE kanban_columns
      ADD CONSTRAINT uq_kanban_board_position UNIQUE(board_id, position);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE kanban_columns DROP CONSTRAINT IF EXISTS uq_kanban_board_position;
    `);
    await queryRunner.query(`
      ALTER TABLE kanban_columns DROP COLUMN IF EXISTS mapped_status_ids;
    `);
    await queryRunner.query(`
      ALTER TABLE kanban_columns DROP COLUMN IF EXISTS board_id;
    `);
    await queryRunner.query(`
      ALTER TABLE project_boards DROP COLUMN IF EXISTS workflow_id;
    `);
    await queryRunner.query(`
      ALTER TABLE project_boards DROP COLUMN IF EXISTS is_default;
    `);
    await queryRunner.query(`
      ALTER TABLE project_boards DROP COLUMN IF EXISTS name;
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS workflows;`);
  }
}

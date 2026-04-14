import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * §15.3–15.4 task-svc: issues, comments, worklogs, links, attachments, watchers, status history, issue_sequences.
 * Drops legacy `tasks` / `task_*` tables if present (dev / greenfield).
 */
export class IssueSchema1739400000000 implements MigrationInterface {
  name = 'IssueSchema1739400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS task_history CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS task_dependencies CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS task_comments CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS task_attachments CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS tasks CASCADE;`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_sequences (
        project_id UUID PRIMARY KEY,
        last_number INT NOT NULL DEFAULT 0
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issues (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL,
        organization_id UUID NOT NULL,
        key VARCHAR(20) NOT NULL UNIQUE,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        issue_type VARCHAR(20) NOT NULL,
        status VARCHAR(50) NOT NULL DEFAULT 'Backlog',
        priority VARCHAR(20) NOT NULL DEFAULT 'Medium',
        assignee_id UUID,
        reporter_id UUID NOT NULL,
        epic_id UUID REFERENCES issues(id) ON DELETE SET NULL,
        parent_id UUID REFERENCES issues(id) ON DELETE SET NULL,
        sprint_id UUID,
        story_points SMALLINT,
        original_est INT NOT NULL DEFAULT 0,
        remaining_est INT NOT NULL DEFAULT 0,
        time_logged INT NOT NULL DEFAULT 0,
        rank DOUBLE PRECISION NOT NULL DEFAULT 0,
        due_date DATE,
        labels TEXT[] NOT NULL DEFAULT '{}',
        custom_fields JSONB NOT NULL DEFAULT '{}',
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_by UUID NOT NULL,
        deleted_at TIMESTAMPTZ
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_sprint ON issues(sprint_id) WHERE sprint_id IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_assignee ON issues(assignee_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_epic ON issues(epic_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(project_id, status);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_rank ON issues(project_id, rank);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_issues_search ON issues USING gin(to_tsvector('english', title));
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_comments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        content TEXT NOT NULL,
        is_edited BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS worklogs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        time_spent INT NOT NULL,
        logged_date DATE NOT NULL DEFAULT CURRENT_DATE,
        comment TEXT,
        source VARCHAR(20) NOT NULL DEFAULT 'manual',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_links (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        source_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        target_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        link_type VARCHAR(30) NOT NULL,
        created_by UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_issue_links_stt UNIQUE (source_id, target_id, link_type)
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_attachments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size BIGINT,
        file_type VARCHAR(100),
        storage_path VARCHAR(500),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_watchers (
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        PRIMARY KEY (issue_id, user_id)
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS issue_status_history (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        from_status VARCHAR(50),
        to_status VARCHAR(50) NOT NULL,
        changed_by UUID NOT NULL,
        changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_status_history_issue ON issue_status_history(issue_id, changed_at DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS issue_status_history CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issue_watchers CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issue_attachments CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issue_links CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS worklogs CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issue_comments CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issues CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS issue_sequences CASCADE;`);
  }
}

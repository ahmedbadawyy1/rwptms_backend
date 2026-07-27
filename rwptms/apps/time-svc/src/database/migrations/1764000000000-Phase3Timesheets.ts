import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase3Timesheets1764000000000 implements MigrationInterface {
  name = 'Phase3Timesheets1764000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS timesheet_periods (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id UUID NOT NULL,
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        total_seconds INT NOT NULL DEFAULT 0,
        billable_seconds INT NOT NULL DEFAULT 0,
        overtime_seconds INT NOT NULL DEFAULT 0,
        submitted_at TIMESTAMPTZ NULL,
        reviewed_by UUID NULL,
        reviewed_at TIMESTAMPTZ NULL,
        manager_note TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_timesheet_periods_org_user_start
        ON timesheet_periods (organization_id, user_id, period_start);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheet_periods_org_user_status
        ON timesheet_periods (organization_id, user_id, status);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS timesheet_entries (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        period_id UUID NOT NULL REFERENCES timesheet_periods(id) ON DELETE CASCADE,
        organization_id UUID NOT NULL,
        issue_id UUID NULL,
        project_id UUID NULL,
        work_date DATE NOT NULL,
        seconds INT NOT NULL DEFAULT 0,
        source VARCHAR(20) NOT NULL DEFAULT 'worklog',
        note TEXT NULL,
        billable BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_period_date
        ON timesheet_entries (period_id, work_date);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_org_period
        ON timesheet_entries (organization_id, period_id);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS timesheet_audits (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        period_id UUID NOT NULL,
        organization_id UUID NOT NULL,
        actor_user_id UUID NOT NULL,
        from_status VARCHAR(20) NULL,
        to_status VARCHAR(20) NOT NULL,
        reason TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheet_audits_period_created
        ON timesheet_audits (period_id, created_at);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS timesheet_policies (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        week_starts_on SMALLINT NOT NULL DEFAULT 1,
        due_weekday SMALLINT NOT NULL DEFAULT 5,
        reminder_hour_local SMALLINT NOT NULL DEFAULT 10,
        rounding_minutes SMALLINT NOT NULL DEFAULT 0,
        require_comment_on_manual BOOLEAN NOT NULL DEFAULT FALSE,
        allow_reopen BOOLEAN NOT NULL DEFAULT TRUE,
        overtime_threshold_seconds INT NULL,
        last_reminder_date DATE NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_timesheet_policies_org
        ON timesheet_policies (organization_id);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS rate_cards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id UUID NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'USD',
        hourly_rate_cents INT NOT NULL,
        effective_from DATE NOT NULL,
        effective_to DATE NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_rate_cards_org_user_from
        ON rate_cards (organization_id, user_id, effective_from);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS rate_cards CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS timesheet_policies CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS timesheet_audits CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS timesheet_entries CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS timesheet_periods CASCADE;`);
  }
}

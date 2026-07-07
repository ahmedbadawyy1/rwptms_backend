import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReportSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'ReportSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS app_usage_summaries (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      UUID NOT NULL,
        report_date  DATE NOT NULL,
        app_name     VARCHAR(255) NOT NULL,
        app_category VARCHAR(30),
        total_secs   INT NOT NULL DEFAULT 0,
        pct_of_day   DECIMAL(5,2),
        generated_at TIMESTAMPTZ NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_app_usage_summaries_user_date_app
        ON app_usage_summaries (user_id, report_date, app_name)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS kpi_thresholds (
        id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id    UUID NOT NULL,
        metric_name        VARCHAR(100) NOT NULL,
        warning_threshold  DECIMAL(12,4),
        critical_threshold DECIMAL(12,4),
        alert_manager      BOOLEAN NOT NULL DEFAULT true,
        alert_employee     BOOLEAN NOT NULL DEFAULT false,
        is_active          BOOLEAN NOT NULL DEFAULT true,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS kpi_alerts (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id         UUID NOT NULL,
        threshold_id    UUID NOT NULL,
        metric_name     VARCHAR(100) NOT NULL,
        metric_value    DECIMAL(12,4) NOT NULL,
        severity        VARCHAR(20) NOT NULL,
        triggered_at    TIMESTAMPTZ NOT NULL,
        resolved_at     TIMESTAMPTZ,
        is_resolved     BOOLEAN NOT NULL DEFAULT false,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_kpi_alerts_org_triggered
        ON kpi_alerts (organization_id, triggered_at)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS productivity_reports (
        id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id                         UUID NOT NULL,
        organization_id                 UUID NOT NULL,
        report_date                     DATE NOT NULL,
        period                          VARCHAR(20) NOT NULL DEFAULT 'day',
        total_work_secs                 INT NOT NULL DEFAULT 0,
        active_secs                     INT NOT NULL DEFAULT 0,
        idle_secs                       INT NOT NULL DEFAULT 0,
        effective_work_secs             INT NOT NULL DEFAULT 0,
        focus_secs                      INT NOT NULL DEFAULT 0,
        expected_shift_secs             INT NOT NULL DEFAULT 0,
        overtime_secs                   INT NOT NULL DEFAULT 0,
        net_overtime_secs               INT NOT NULL DEFAULT 0,
        productivity_pct                DECIMAL(5,2),
        raw_productivity_score          DECIMAL(5,2),
        policy_adjusted_productivity_score DECIMAL(5,2),
        active_ratio                    DECIMAL(7,4),
        focus_ratio                     DECIMAL(7,4),
        task_efficiency_ratio           DECIMAL(7,4),
        idle_penalty                    DECIMAL(7,4),
        tasks_started                   INT NOT NULL DEFAULT 0,
        tasks_completed                 INT NOT NULL DEFAULT 0,
        tasks_overdue                   INT NOT NULL DEFAULT 0,
        story_points_completed          DECIMAL(10,2) NOT NULL DEFAULT 0,
        expected_story_points           DECIMAL(10,2) NOT NULL DEFAULT 0,
        estimated_hours                 DECIMAL(10,2) NOT NULL DEFAULT 0,
        actual_hours                    DECIMAL(10,2) NOT NULL DEFAULT 0,
        efficiency_pct                  DECIMAL(5,2),
        top_app                         VARCHAR(255),
        productive_app_pct              DECIMAL(5,2),
        distracting_app_pct             DECIMAL(5,2),
        attendance_status               VARCHAR(30) NOT NULL DEFAULT 'present',
        is_late                         BOOLEAN NOT NULL DEFAULT false,
        left_early                      BOOLEAN NOT NULL DEFAULT false,
        is_holiday                      BOOLEAN NOT NULL DEFAULT false,
        is_on_leave                     BOOLEAN NOT NULL DEFAULT false,
        score_confidence                VARCHAR(12) NOT NULL DEFAULT 'medium',
        confidence_reasons              JSONB NOT NULL DEFAULT '[]'::jsonb,
        policy_snapshot                 JSONB NOT NULL DEFAULT '{}'::jsonb,
        fairness_flags                  JSONB NOT NULL DEFAULT '[]'::jsonb,
        requires_human_review           BOOLEAN NOT NULL DEFAULT false,
        generated_at                    TIMESTAMPTZ NOT NULL,
        created_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_productivity_reports_user_date
        ON productivity_reports (user_id, report_date)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS productivity_targets (
        id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id       UUID NOT NULL,
        user_id               UUID,
        team_id               UUID,
        period                VARCHAR(20) NOT NULL DEFAULT 'day',
        expected_story_points DECIMAL(10,2),
        expected_tasks        INT,
        effective_from        DATE,
        effective_to          DATE,
        is_active             BOOLEAN NOT NULL DEFAULT true,
        created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_productivity_targets_org_user_active
        ON productivity_targets (organization_id, user_id, is_active)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_productivity_targets_org_team_active
        ON productivity_targets (organization_id, team_id, is_active)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS report_exports (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        requested_by UUID NOT NULL,
        report_type  VARCHAR(50) NOT NULL,
        format       VARCHAR(10) NOT NULL,
        parameters   JSONB,
        status       VARCHAR(20) NOT NULL DEFAULT 'pending',
        file_path    VARCHAR(512),
        file_size    BIGINT,
        generated_at TIMESTAMPTZ,
        expires_at   TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS report_exports CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS productivity_targets CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS productivity_reports CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS kpi_alerts CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS kpi_thresholds CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS app_usage_summaries CASCADE`);
  }
}

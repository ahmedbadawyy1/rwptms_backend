import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'AdminSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS agent_versions (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        version         VARCHAR(50) NOT NULL UNIQUE,
        platform        VARCHAR(20) NOT NULL DEFAULT 'all',
        release_notes   TEXT,
        download_url    VARCHAR(512),
        checksum        VARCHAR(255),
        is_mandatory    BOOLEAN NOT NULL DEFAULT false,
        released_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_agent_versions_platform
          CHECK (platform IN ('windows', 'macos', 'linux', 'all'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id         UUID,
        action          VARCHAR(100) NOT NULL,
        resource_type   VARCHAR(100) NOT NULL,
        resource_id     UUID,
        old_values      JSONB,
        new_values      JSONB,
        ip_address      VARCHAR(45),
        user_agent      TEXT,
        performed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS monitoring_policies (
        id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id           UUID NOT NULL UNIQUE,
        screenshots_enabled       BOOLEAN NOT NULL DEFAULT false,
        screenshot_interval_mins  INT NOT NULL DEFAULT 10,
        screenshot_retention_days INT NOT NULL DEFAULT 30,
        idle_threshold_mins       INT NOT NULL DEFAULT 5,
        track_window_titles       BOOLEAN NOT NULL DEFAULT true,
        employees_can_view_own    BOOLEAN NOT NULL DEFAULT true,
        policy_version            INT NOT NULL DEFAULT 1,
        policy_acknowledged_at    TIMESTAMPTZ,
        created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_screenshot_interval
          CHECK (screenshot_interval_mins >= 1 AND screenshot_interval_mins <= 60),
        CONSTRAINT chk_screenshot_retention
          CHECK (screenshot_retention_days >= 7 AND screenshot_retention_days <= 365),
        CONSTRAINT chk_idle_threshold
          CHECK (idle_threshold_mins >= 1 AND idle_threshold_mins <= 30)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS policy_acknowledgements (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         UUID NOT NULL,
        organization_id UUID NOT NULL,
        policy_version  INT NOT NULL,
        acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        ip_address      VARCHAR(45),
        CONSTRAINT uq_policy_ack_user_org UNIQUE (user_id, organization_id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        key         VARCHAR(200) NOT NULL UNIQUE,
        value       TEXT,
        description TEXT,
        updated_by  UUID,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS system_settings CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS policy_acknowledgements CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS monitoring_policies CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS audit_logs CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS agent_versions CASCADE`);
  }
}

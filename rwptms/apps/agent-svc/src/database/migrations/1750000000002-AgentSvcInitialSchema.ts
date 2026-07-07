import { MigrationInterface, QueryRunner } from 'typeorm';

export class AgentSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'AgentSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          UUID NOT NULL,
        work_session_id  UUID,
        organization_id  UUID NOT NULL,
        app_name         VARCHAR(255) NOT NULL,
        window_title     VARCHAR(500),
        active_tab_url   VARCHAR(2048),
        activity_type    VARCHAR(20) NOT NULL,
        app_category     VARCHAR(30) NOT NULL DEFAULT 'uncategorized',
        started_at       TIMESTAMPTZ NOT NULL,
        ended_at         TIMESTAMPTZ,
        duration_secs    INT,
        recorded_at      TIMESTAMPTZ NOT NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_logs_user_app_started
        ON activity_logs (user_id, app_name, started_at)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS agent_installations (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         UUID NOT NULL,
        organization_id UUID NOT NULL,
        platform        VARCHAR(20) NOT NULL,
        agent_version   VARCHAR(50),
        hostname        VARCHAR(255) NOT NULL,
        first_seen_at   TIMESTAMPTZ NOT NULL,
        last_seen_at    TIMESTAMPTZ NOT NULL,
        is_active       BOOLEAN NOT NULL DEFAULT true,
        signing_key_hash VARCHAR(255),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_agent_installations_platform
          CHECK (platform IN ('windows', 'macos', 'linux'))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_agent_installations_user_hostname
        ON agent_installations (user_id, hostname)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS app_classifications (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID,
        app_name        VARCHAR(255) NOT NULL,
        match_pattern   VARCHAR(255),
        category        VARCHAR(30) NOT NULL,
        is_global       BOOLEAN NOT NULL DEFAULT false,
        created_by      UUID,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_app_classifications_org_app
        ON app_classifications (organization_id, app_name)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS app_classifications CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS agent_installations CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS activity_logs CASCADE`);
  }
}

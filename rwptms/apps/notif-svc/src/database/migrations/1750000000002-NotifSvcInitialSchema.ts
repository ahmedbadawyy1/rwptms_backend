import { MigrationInterface, QueryRunner } from 'typeorm';

export class NotifSvcInitialSchema1750000000002 implements MigrationInterface {
  name = 'NotifSvcInitialSchema1750000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         UUID NOT NULL,
        organization_id UUID NOT NULL,
        type            VARCHAR(50) NOT NULL,
        status          VARCHAR(20) NOT NULL DEFAULT 'unread',
        title           VARCHAR(255) NOT NULL,
        body            TEXT,
        reference_type  VARCHAR(100),
        reference_id    UUID,
        data            JSONB,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        read_at         TIMESTAMPTZ
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_notifications_user_created
        ON notifications (user_id, created_at)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS notification_preferences (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id       UUID NOT NULL UNIQUE,
        email_enabled BOOLEAN NOT NULL DEFAULT true,
        in_app_enabled BOOLEAN NOT NULL DEFAULT true,
        task_overdue  BOOLEAN NOT NULL DEFAULT true,
        task_assigned BOOLEAN NOT NULL DEFAULT true,
        kpi_breach    BOOLEAN NOT NULL DEFAULT true,
        report_ready  BOOLEAN NOT NULL DEFAULT true,
        daily_summary BOOLEAN NOT NULL DEFAULT true,
        chat_messages BOOLEAN NOT NULL DEFAULT true,
        dm_messages   BOOLEAN NOT NULL DEFAULT true,
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS webhooks (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        name            VARCHAR(255) NOT NULL,
        url             VARCHAR(1000) NOT NULL,
        secret          VARCHAR(255) NOT NULL,
        events          TEXT NOT NULL DEFAULT '',
        is_active       BOOLEAN NOT NULL DEFAULT true,
        created_by      UUID NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_webhooks_org
        ON webhooks (organization_id)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        webhook_id    UUID NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
        event         VARCHAR(100) NOT NULL,
        payload       JSONB NOT NULL,
        http_status   INT,
        response_body TEXT,
        attempt_count INT NOT NULL DEFAULT 1,
        next_retry_at TIMESTAMPTZ,
        delivered_at  TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook_created
        ON webhook_deliveries (webhook_id, created_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS webhook_deliveries CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS webhooks CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS notification_preferences CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS notifications CASCADE`);
  }
}

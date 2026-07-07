import { MigrationInterface, QueryRunner } from 'typeorm';

export class QuotaAndMeteringSchema1751000000000 implements MigrationInterface {
  name = 'QuotaAndMeteringSchema1751000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE features
        ADD COLUMN IF NOT EXISTS metering_type VARCHAR(30) DEFAULT 'boolean',
        ADD COLUMN IF NOT EXISTS default_limit_unit VARCHAR(30) DEFAULT 'per_month',
        ADD COLUMN IF NOT EXISTS usage_metric_key VARCHAR(100)
    `);

    await queryRunner.query(`
      ALTER TABLE plan_features
        ADD COLUMN IF NOT EXISTS limit_unit VARCHAR(30),
        ADD COLUMN IF NOT EXISTS overage_policy VARCHAR(20) DEFAULT 'block'
    `);

    await queryRunner.query(`
      ALTER TABLE plans
        ADD COLUMN IF NOT EXISTS version INT DEFAULT 1
    `);

    await queryRunner.query(`
      ALTER TABLE org_subscriptions
        ADD COLUMN IF NOT EXISTS plan_version INT DEFAULT 1,
        ADD COLUMN IF NOT EXISTS pending_plan_id UUID,
        ADD COLUMN IF NOT EXISTS pending_plan_effective_at TIMESTAMPTZ
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_usage_snapshots (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id UUID NOT NULL,
        metric VARCHAR(80) NOT NULL,
        used NUMERIC(14,4) NOT NULL DEFAULT 0,
        period_start TIMESTAMPTZ,
        period_end TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (org_id, metric, period_start)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_org_usage_snapshots_org
        ON org_usage_snapshots (org_id)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_addon_purchases (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id UUID NOT NULL,
        metric VARCHAR(80) NOT NULL,
        quantity_added NUMERIC(14,4) NOT NULL,
        stripe_payment_intent_id VARCHAR(120),
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS plan_offer_plans (
        offer_id UUID NOT NULL REFERENCES plan_offers(id) ON DELETE CASCADE,
        plan_id UUID NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        PRIMARY KEY (offer_id, plan_id)
      )
    `);

    await queryRunner.query(`
      ALTER TABLE plan_offers
        ALTER COLUMN plan_id DROP NOT NULL
    `).catch(() => undefined);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS plan_offer_plans`);
    await queryRunner.query(`DROP TABLE IF EXISTS org_addon_purchases`);
    await queryRunner.query(`DROP TABLE IF EXISTS org_usage_snapshots`);
    await queryRunner.query(`
      ALTER TABLE org_subscriptions
        DROP COLUMN IF EXISTS pending_plan_effective_at,
        DROP COLUMN IF EXISTS pending_plan_id,
        DROP COLUMN IF EXISTS plan_version
    `);
    await queryRunner.query(`ALTER TABLE plans DROP COLUMN IF EXISTS version`);
    await queryRunner.query(`
      ALTER TABLE plan_features
        DROP COLUMN IF EXISTS overage_policy,
        DROP COLUMN IF EXISTS limit_unit
    `);
    await queryRunner.query(`
      ALTER TABLE features
        DROP COLUMN IF EXISTS usage_metric_key,
        DROP COLUMN IF EXISTS default_limit_unit,
        DROP COLUMN IF EXISTS metering_type
    `);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial billing schema: all 9 billing-svc tables.
 * Safe to run against an empty postgres-billing DB or one that was bootstrapped via schema:sync.
 * Uses CREATE TABLE IF NOT EXISTS and CREATE INDEX IF NOT EXISTS so it is idempotent.
 */
export class BillingInitialSchema1750000000000 implements MigrationInterface {
  name = 'BillingInitialSchema1750000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── features ──────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS features (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        key         VARCHAR(100) NOT NULL UNIQUE,
        name        VARCHAR(150) NOT NULL,
        description TEXT,
        category    VARCHAR(80)  NOT NULL DEFAULT 'general',
        is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
        sort_order  INT          NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
      );
    `);

    // ── plans ──────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS plans (
        id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        slug            VARCHAR(80)  NOT NULL UNIQUE,
        name            VARCHAR(150) NOT NULL,
        description     TEXT,
        tagline         VARCHAR(200),
        max_users       INT,
        max_projects    INT,
        max_storage_gb  INT,
        trial_days      INT          NOT NULL DEFAULT 0,
        min_seats       INT          NOT NULL DEFAULT 1,
        is_public       BOOLEAN      NOT NULL DEFAULT TRUE,
        is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
        deployment_type VARCHAR(30)  NOT NULL DEFAULT 'cloud_shared',
        stripe_product_id VARCHAR(120),
        sort_order      INT          NOT NULL DEFAULT 0,
        created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
        updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
      );
    `);

    // ── plan_pricing ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS plan_pricing (
        id             UUID           PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_id        UUID           NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        interval       VARCHAR(10)    NOT NULL,
        price_per_seat NUMERIC(10,2)  NOT NULL,
        currency       VARCHAR(3)     NOT NULL DEFAULT 'usd',
        stripe_price_id VARCHAR(120),
        is_active      BOOLEAN        NOT NULL DEFAULT TRUE,
        created_at     TIMESTAMPTZ    NOT NULL DEFAULT now(),
        updated_at     TIMESTAMPTZ    NOT NULL DEFAULT now(),
        CONSTRAINT uq_plan_pricing_plan_interval_currency UNIQUE (plan_id, interval, currency)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_plan_pricing_plan ON plan_pricing(plan_id);
    `);

    // ── plan_features ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS plan_features (
        id          UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_id     UUID    NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        feature_id  UUID    NOT NULL REFERENCES features(id) ON DELETE CASCADE,
        enabled     BOOLEAN NOT NULL DEFAULT TRUE,
        limit_value INT,
        CONSTRAINT uq_plan_features_plan_feature UNIQUE (plan_id, feature_id)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_plan_features_plan ON plan_features(plan_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_plan_features_feature ON plan_features(feature_id);
    `);

    // ── plan_offers ───────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS plan_offers (
        id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_id           UUID          NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        name              VARCHAR(150)  NOT NULL,
        description       TEXT,
        offer_type        VARCHAR(30)   NOT NULL,
        discount_percent  NUMERIC(5,2),
        discount_amount   NUMERIC(10,2),
        coupon_code       VARCHAR(80)   UNIQUE,
        duration_months   INT,
        trial_days_override INT,
        valid_from        TIMESTAMPTZ,
        valid_until       TIMESTAMPTZ,
        max_redemptions   INT,
        redemptions_used  INT           NOT NULL DEFAULT 0,
        is_public         BOOLEAN       NOT NULL DEFAULT TRUE,
        is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
        stripe_coupon_id  VARCHAR(120),
        org_id            UUID,
        created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
        updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_plan_offers_plan ON plan_offers(plan_id);
    `);

    // ── org_subscriptions ─────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_subscriptions (
        id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id                  UUID          NOT NULL UNIQUE,
        plan_id                 UUID          NOT NULL REFERENCES plans(id),
        billing_interval        VARCHAR(10)   NOT NULL DEFAULT 'monthly',
        price_per_seat          NUMERIC(10,2) NOT NULL DEFAULT 0,
        custom_price_per_seat   NUMERIC(10,2),
        applied_offer_id        UUID,
        status                  VARCHAR(20)   NOT NULL DEFAULT 'active',
        stripe_customer_id      VARCHAR(120),
        stripe_subscription_id  VARCHAR(120),
        seats_purchased         INT           NOT NULL DEFAULT 1,
        seats_used              INT           NOT NULL DEFAULT 1,
        billing_email           VARCHAR(255),
        current_period_start    TIMESTAMPTZ,
        current_period_end      TIMESTAMPTZ,
        trial_ends_at           TIMESTAMPTZ,
        canceled_at             TIMESTAMPTZ,
        created_at              TIMESTAMPTZ   NOT NULL DEFAULT now(),
        updated_at              TIMESTAMPTZ   NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_org_subscriptions_org ON org_subscriptions(org_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_org_subscriptions_status ON org_subscriptions(status);
    `);

    // ── org_feature_overrides ─────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS org_feature_overrides (
        id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id      UUID        NOT NULL,
        feature_key VARCHAR(100) NOT NULL,
        enabled     BOOLEAN     NOT NULL DEFAULT TRUE,
        limit_value INT,
        expires_at  TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_org_feature_override UNIQUE (org_id, feature_key)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_org_feature_overrides_org ON org_feature_overrides(org_id);
    `);

    // ── enterprise_licenses ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS enterprise_licenses (
        id                     UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id                 UUID         NOT NULL UNIQUE,
        license_key_hash       VARCHAR(255) NOT NULL,
        plan_id                UUID         NOT NULL,
        max_users              INT          NOT NULL DEFAULT 50,
        valid_from             TIMESTAMPTZ  NOT NULL,
        valid_until            TIMESTAMPTZ  NOT NULL,
        deployment_fingerprint TEXT,
        is_active              BOOLEAN      NOT NULL DEFAULT TRUE,
        created_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
        updated_at             TIMESTAMPTZ  NOT NULL DEFAULT now()
      );
    `);

    // ── billing_events ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS billing_events (
        id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id          UUID,
        event_type      VARCHAR(100) NOT NULL,
        stripe_event_id VARCHAR(120),
        payload         JSONB,
        processed_at    TIMESTAMPTZ,
        error_message   TEXT,
        created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_events_org ON billing_events(org_id);
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uidx_billing_events_stripe
        ON billing_events(stripe_event_id)
        WHERE stripe_event_id IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS billing_events CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS enterprise_licenses CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS org_feature_overrides CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS org_subscriptions CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS plan_offers CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS plan_features CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS plan_pricing CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS plans CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS features CASCADE;`);
  }
}

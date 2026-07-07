import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds SaaS multi-tenant columns to the organizations table.
 * Safe for existing production DBs — uses ALTER TABLE ... ADD COLUMN IF NOT EXISTS.
 */
export class OrgSaaSTenantColumns1750000000001 implements MigrationInterface {
  name = 'OrgSaaSTenantColumns1750000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE organizations
        ADD COLUMN IF NOT EXISTS tenant_tier     VARCHAR(30)  NOT NULL DEFAULT 'shared',
        ADD COLUMN IF NOT EXISTS db_connection_key VARCHAR(100),
        ADD COLUMN IF NOT EXISTS custom_domain   VARCHAR(255);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_organizations_slug ON organizations(slug);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_organizations_is_active ON organizations(is_active);
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN organizations.tenant_tier IS
        'Tenancy isolation: shared, dedicated_schema, dedicated_instance, on_prem';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN organizations.db_connection_key IS
        'Named connection key resolved at runtime from ENTERPRISE_DB_CONNECTIONS env. NULL for shared-tier orgs.';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN organizations.custom_domain IS
        'Optional white-label domain e.g. portal.acme.com. Requires Nginx + TLS config.';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE organizations
        DROP COLUMN IF EXISTS tenant_tier,
        DROP COLUMN IF EXISTS db_connection_key,
        DROP COLUMN IF EXISTS custom_domain;
    `);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_organizations_slug;`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_organizations_is_active;`);
  }
}

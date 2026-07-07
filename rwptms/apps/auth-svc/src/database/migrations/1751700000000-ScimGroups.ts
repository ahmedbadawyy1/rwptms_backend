import { MigrationInterface, QueryRunner } from 'typeorm';

export class ScimGroups1751700000000 implements MigrationInterface {
  name = 'ScimGroups1751700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "scim_groups" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "org_id" uuid NOT NULL,
        "display_name" varchar(200) NOT NULL,
        "external_id" varchar(200),
        "mapped_role" varchar(40),
        "member_user_ids" uuid[] NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_scim_groups_org_display"
      ON "scim_groups" ("org_id", "display_name")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "scim_groups"`);
  }
}

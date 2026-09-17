import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrgAgentAttendanceFlags1751400000000 implements MigrationInterface {
  name = 'OrgAgentAttendanceFlags1751400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "organizations"
      ADD COLUMN IF NOT EXISTS "require_agent_for_checkin" boolean NOT NULL DEFAULT false
    `);
    await queryRunner.query(`
      ALTER TABLE "organizations"
      ADD COLUMN IF NOT EXISTS "auto_checkout_on_agent_stop" boolean NOT NULL DEFAULT false
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "organizations" DROP COLUMN IF EXISTS "auto_checkout_on_agent_stop"`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" DROP COLUMN IF EXISTS "require_agent_for_checkin"`,
    );
  }
}

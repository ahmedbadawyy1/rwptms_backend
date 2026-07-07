import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrgLegalHold1751300000000 implements MigrationInterface {
  name = 'OrgLegalHold1751300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "organizations"
      ADD COLUMN IF NOT EXISTS "legal_hold" boolean NOT NULL DEFAULT false
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "organizations" DROP COLUMN IF EXISTS "legal_hold"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Google Meet–style anonymous hosting:
 * - host_user_id nullable for personal (no-login) meetings
 * - host_secret_hash proves host for lock/admit/end without JWT
 * - personal_meet_orgs tracks synthetic org used for public Meet creates
 */
export class PublicMeetHost1765100000000 implements MigrationInterface {
  name = 'PublicMeetHost1765100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
        ALTER COLUMN host_user_id DROP NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE meetings
        ADD COLUMN IF NOT EXISTS host_secret_hash VARCHAR(128)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS personal_meet_orgs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL UNIQUE,
        label VARCHAR(64) NOT NULL DEFAULT 'personal',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS personal_meet_orgs`);
    await queryRunner.query(`
      ALTER TABLE meetings
        DROP COLUMN IF EXISTS host_secret_hash
    `);
    await queryRunner.query(`
      UPDATE meetings SET host_user_id = '00000000-0000-4000-8000-000000000000'
      WHERE host_user_id IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE meetings
        ALTER COLUMN host_user_id SET NOT NULL
    `);
  }
}

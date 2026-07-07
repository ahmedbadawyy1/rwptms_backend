import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Links customer users to global auth identity (multi-org / Jira-style login).
 * Backfill: auth_user_id = id for existing rows (legacy single-org model).
 */
export class UsersAuthUserId1751000000002 implements MigrationInterface {
  name = 'UsersAuthUserId1751000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS auth_user_id UUID;
    `);
    await queryRunner.query(`
      UPDATE users SET auth_user_id = id WHERE auth_user_id IS NULL;
    `);
    await queryRunner.query(`
      ALTER TABLE users
        ALTER COLUMN auth_user_id SET NOT NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON users(auth_user_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_users_auth_user_id;`);
    await queryRunner.query(`
      ALTER TABLE users DROP COLUMN IF EXISTS auth_user_id;
    `);
  }
}

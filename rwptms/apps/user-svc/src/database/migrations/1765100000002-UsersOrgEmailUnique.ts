import { MigrationInterface, QueryRunner } from 'typeorm';

export class UsersOrgEmailUnique1765100000002 implements MigrationInterface {
  name = 'UsersOrgEmailUnique1765100000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_users_organization_email
        ON users (organization_id, email)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_users_organization_email
    `);
  }
}
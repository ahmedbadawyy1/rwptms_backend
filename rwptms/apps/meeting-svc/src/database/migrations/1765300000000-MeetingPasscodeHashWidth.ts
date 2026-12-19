import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingPasscodeHashWidth1765300000000 implements MigrationInterface {
  name = 'MeetingPasscodeHashWidth1765300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
        ALTER COLUMN passcode_hash TYPE VARCHAR(255)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
        ALTER COLUMN passcode_hash TYPE VARCHAR(128)
    `);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingGuestDeviceHash1765800000000 implements MigrationInterface {
  name = 'MeetingGuestDeviceHash1765800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "meeting_participants"
      ADD COLUMN IF NOT EXISTS "guest_device_hash" varchar(64) NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_meeting_participants_guest_device"
      ON "meeting_participants" ("meeting_id", "guest_device_hash")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_meeting_participants_guest_device"`,
    );
    await queryRunner.query(`
      ALTER TABLE "meeting_participants"
      DROP COLUMN IF EXISTS "guest_device_hash"
    `);
  }
}

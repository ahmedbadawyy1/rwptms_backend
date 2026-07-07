import { MigrationInterface, QueryRunner } from 'typeorm';

export class MeetingLinksAndRecording1751800000000 implements MigrationInterface {
  name = 'MeetingLinksAndRecording1751800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
      ADD COLUMN IF NOT EXISTS linked_task_ids UUID[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS recording_url TEXT,
      ADD COLUMN IF NOT EXISTS recording_duration_sec INT
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE meetings
      DROP COLUMN IF EXISTS recording_duration_sec,
      DROP COLUMN IF EXISTS recording_url,
      DROP COLUMN IF EXISTS linked_task_ids
    `);
  }
}

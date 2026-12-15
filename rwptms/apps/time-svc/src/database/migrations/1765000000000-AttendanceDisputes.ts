import { MigrationInterface, QueryRunner } from 'typeorm';

export class AttendanceDisputes1765000000000 implements MigrationInterface {
  name = 'AttendanceDisputes1765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS attendance_disputes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        user_id uuid NOT NULL,
        work_session_id uuid NULL,
        date date NOT NULL,
        category varchar(60) NOT NULL,
        reason text NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'pending',
        manager_note text NULL,
        reviewed_by uuid NULL,
        reviewed_at timestamptz NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_attendance_disputes_org_status_created
        ON attendance_disputes (organization_id, status, created_at DESC);
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS attendance_dispute_audit (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        dispute_id uuid NOT NULL,
        actor_user_id uuid NOT NULL,
        action varchar(40) NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_attendance_dispute_audit_dispute
        ON attendance_dispute_audit (dispute_id, created_at DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS attendance_dispute_audit`);
    await queryRunner.query(`DROP TABLE IF EXISTS attendance_disputes`);
  }
}
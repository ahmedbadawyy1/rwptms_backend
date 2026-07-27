import { MigrationInterface, QueryRunner } from 'typeorm';

export class WorklogPeriodLocks1764100000000 implements MigrationInterface {
  name = 'WorklogPeriodLocks1764100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS worklog_period_locks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id UUID NOT NULL,
        from_date DATE NOT NULL,
        to_date DATE NOT NULL,
        timesheet_period_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_worklog_period_locks_org_period
        ON worklog_period_locks (organization_id, timesheet_period_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_worklog_period_locks_user_range
        ON worklog_period_locks (organization_id, user_id, from_date, to_date);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS worklog_period_locks CASCADE;`);
  }
}

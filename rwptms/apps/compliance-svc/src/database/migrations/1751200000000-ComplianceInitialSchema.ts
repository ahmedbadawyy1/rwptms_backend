import { MigrationInterface, QueryRunner } from 'typeorm';

export class ComplianceInitialSchema1751200000000 implements MigrationInterface {
  name = 'ComplianceInitialSchema1751200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS compliance_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id UUID NOT NULL,
        requested_by_user_id UUID NOT NULL,
        type VARCHAR(20) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'queued',
        result JSONB,
        error_message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        completed_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_compliance_jobs_org ON compliance_jobs(org_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS compliance_jobs CASCADE`);
  }
}

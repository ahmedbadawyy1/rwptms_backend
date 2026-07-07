import { MigrationInterface, QueryRunner } from 'typeorm';

export class StandupSummaries1751800000001 implements MigrationInterface {
  name = 'StandupSummaries1751800000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS standup_summaries (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        user_id UUID NOT NULL,
        target_user_id UUID NOT NULL,
        summary_date DATE NOT NULL,
        summary_text TEXT NOT NULL,
        source VARCHAR(20) NOT NULL DEFAULT 'rule_based',
        model VARCHAR(120),
        context JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_standup_summaries_org_target_date
      ON standup_summaries (organization_id, target_user_id, summary_date)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS standup_summaries CASCADE`);
  }
}

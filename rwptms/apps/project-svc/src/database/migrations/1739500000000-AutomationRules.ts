import { MigrationInterface, QueryRunner } from 'typeorm';

export class AutomationRules1739500000000 implements MigrationInterface {
  name = 'AutomationRules1739500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS automation_rules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name VARCHAR(200) NOT NULL,
        trigger_type VARCHAR(64) NOT NULL,
        trigger_config JSONB NOT NULL DEFAULT '{}',
        condition_type VARCHAR(64) NOT NULL,
        condition_config JSONB NOT NULL DEFAULT '{}',
        action_type VARCHAR(64) NOT NULL,
        action_config JSONB NOT NULL DEFAULT '{}',
        is_active BOOLEAN NOT NULL DEFAULT false,
        template_key VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_automation_rules_project_template UNIQUE (project_id, template_key)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_automation_rules_project ON automation_rules(project_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS automation_rules CASCADE;`);
  }
}

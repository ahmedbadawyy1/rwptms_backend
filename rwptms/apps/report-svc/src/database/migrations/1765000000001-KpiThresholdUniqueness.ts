import { MigrationInterface, QueryRunner } from 'typeorm';

const ALIAS_SQL = `
  UPDATE kpi_thresholds SET metric_name = 'idle_pct'
    WHERE metric_name IN ('idleHours', 'idle_hours');
  UPDATE kpi_thresholds SET metric_name = 'productivity_pct'
    WHERE metric_name IN ('productivityPct');
`;

export class KpiThresholdUniqueness1765000000001 implements MigrationInterface {
  name = 'KpiThresholdUniqueness1765000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(ALIAS_SQL);
    await queryRunner.query(`
      WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY organization_id, metric_name
                 ORDER BY created_at DESC
               ) AS rn
        FROM kpi_thresholds
        WHERE is_active = true
      )
      UPDATE kpi_thresholds t
      SET is_active = false
      FROM ranked r
      WHERE t.id = r.id AND r.rn > 1;
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kpi_thresholds_org_metric_active
      ON kpi_thresholds (organization_id, metric_name)
      WHERE is_active = true;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_kpi_thresholds_org_metric_active`,
    );
  }
}
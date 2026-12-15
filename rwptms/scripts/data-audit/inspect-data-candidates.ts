/**
 * Read-only audit for BE-10..BE-14. Writes JSON under docs/ops/data-audit/.
 * Run: npx tsx scripts/data-audit/inspect-data-candidates.ts
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import pg from 'pg';

const OUT_DIR = join(__dirname, '../../docs/ops/data-audit');

const DBS: Record<string, { port: number; db: string; queries: string[] }> = {
  users: {
    port: 5434,
    db: 'rwptms_users',
    queries: [
      `SELECT id, email, first_name, last_name, status FROM users
       WHERE LOWER(TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,''))) LIKE '%ahmed%badawy%'`,
    ],
  },
  projects: {
    port: 5435,
    db: 'rwptms_projects',
    queries: [
      `SELECT id, name, status, organization_id FROM projects
       WHERE LOWER(name) IN ('test1','new','gceh','form')`,
    ],
  },
  tasks: {
    port: 5436,
    db: 'rwptms_tasks',
    queries: [
      `SELECT id, title, project_id, deleted_at FROM issues
       WHERE LOWER(title) IN ('task1','task6','task7') OR title ILIKE '%lorem%ipsum%'`,
    ],
  },
  notion: {
    port: 5444,
    db: 'rwptms_notion',
    queries: [
      `SELECT id, title, organization_id, deleted_at FROM pages
       WHERE LOWER(title) IN ('ssss','dd','sdf','gamgom')`,
    ],
  },
  agent: {
    port: 5438,
    db: 'rwptms_agent',
    queries: [
      `SELECT id, display_name, app_name, organization_id FROM app_classifications
       WHERE display_name ILIKE '%arcgis%' OR app_name ILIKE '%arcgis%'`,
    ],
  },
};

async function run() {
  mkdirSync(OUT_DIR, { recursive: true });
  const report: Record<string, unknown> = { generatedAt: new Date().toISOString() };

  for (const [key, cfg] of Object.entries(DBS)) {
    const client = new pg.Client({
      host: 'localhost',
      port: cfg.port,
      user: 'rwptms',
      password: 'rwptms_secret',
      database: cfg.db,
      connectionTimeoutMillis: 3000,
    });
    try {
      await client.connect();
      const rows: unknown[] = [];
      for (const q of cfg.queries) {
        const res = await client.query(q);
        rows.push(...res.rows);
      }
      report[key] = { ok: true, rows };
    } catch (err) {
      report[key] = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  const outPath = join(OUT_DIR, `inspect-${Date.now()}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Wrote ${outPath}`);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
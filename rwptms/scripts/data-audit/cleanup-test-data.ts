/**
 * Reversible soft-delete / archive for BE-11..BE-14 candidates.
 *
 * Dry-run (default):
 *   npx tsx scripts/data-audit/cleanup-test-data.ts
 *
 * Apply:
 *   npx tsx scripts/data-audit/cleanup-test-data.ts --apply --approved-by=ahmed
 *
 * Users (BE-10): three "ahmed badawy" rows have distinct emails — not auto-merged.
 * Inverse SQL is written under docs/ops/data-audit/backups/.
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import pg from 'pg';

const APPLY = process.argv.includes('--apply');
const approvedBy =
  process.argv.find((a) => a.startsWith('--approved-by='))?.split('=')[1] ??
  '';

const ORG_ID = '3aecc847-7d33-4c9d-9d26-63feefde366f';
const PROJECT_IDS = [
  'abd2e393-e84f-42ce-94d7-6e4c9981cb5c', // new
  '17a5334d-26cc-452c-934c-c9cd20b6bdc0', // form
  'a7d26cb4-3e0f-4f25-8eeb-079567949f70', // gceh
  'ef76e70b-94af-41e9-bea6-67b65a002809', // test1
];
const ISSUE_IDS = [
  '69cc38d8-4f0a-48f2-b9ec-ab98ea7eb8d7', // task1
  'e62b378e-facf-4230-8b67-6ba547db391f', // task7
  '14c89d7c-67b1-4120-bc71-4e0402ec036e', // task6
];

const OUT = join(__dirname, '../../docs/ops/data-audit/backups');

function client(port: number, database: string) {
  return new pg.Client({
    host: 'localhost',
    port,
    user: 'rwptms',
    password: 'rwptms_secret',
    database,
    connectionTimeoutMillis: 5000,
  });
}

async function main() {
  if (APPLY && !approvedBy.trim()) {
    console.error('Refuse apply without --approved-by=<name>');
    process.exit(1);
  }

  mkdirSync(OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup: Record<string, unknown> = {
    stamp,
    mode: APPLY ? 'apply' : 'dry-run',
    approvedBy: approvedBy || null,
    orgId: ORG_ID,
  };
  const inverseSql: string[] = [
    '-- Inverse of cleanup-test-data.ts',
    `-- Generated ${stamp}`,
  ];

  // --- Projects: archive ---
  const projectsDb = client(5435, 'rwptms_projects');
  await projectsDb.connect();
  const projectsBefore = await projectsDb.query(
    `SELECT id, name, status FROM projects WHERE id = ANY($1::uuid[])`,
    [PROJECT_IDS],
  );
  backup.projects = projectsBefore.rows;
  for (const row of projectsBefore.rows) {
    inverseSql.push(
      `UPDATE projects SET status = '${row.status}' WHERE id = '${row.id}';`,
    );
  }
  if (APPLY) {
    const r = await projectsDb.query(
      `UPDATE projects SET status = 'archived', updated_at = now()
       WHERE id = ANY($1::uuid[]) AND organization_id = $2
       RETURNING id, name, status`,
      [PROJECT_IDS, ORG_ID],
    );
    backup.projectsArchived = r.rows;
    console.log(`Archived ${r.rowCount} projects`);
  } else {
    console.log(`[dry-run] Would archive ${projectsBefore.rows.length} projects`);
  }
  await projectsDb.end();

  // --- Issues: soft delete ---
  const tasksDb = client(5436, 'rwptms_tasks');
  await tasksDb.connect();
  const issuesBefore = await tasksDb.query(
    `SELECT id, title, project_id, deleted_at FROM issues WHERE id = ANY($1::uuid[])`,
    [ISSUE_IDS],
  );
  backup.issues = issuesBefore.rows;
  for (const row of issuesBefore.rows) {
    inverseSql.push(
      `UPDATE issues SET deleted_at = ${
        row.deleted_at ? `'${row.deleted_at.toISOString()}'` : 'NULL'
      } WHERE id = '${row.id}';`,
    );
  }
  if (APPLY) {
    const r = await tasksDb.query(
      `UPDATE issues SET deleted_at = now()
       WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
       RETURNING id, title, deleted_at`,
      [ISSUE_IDS],
    );
    backup.issuesSoftDeleted = r.rows;
    console.log(`Soft-deleted ${r.rowCount} issues`);
  } else {
    console.log(`[dry-run] Would soft-delete ${issuesBefore.rows.length} issues`);
  }
  await tasksDb.end();

  // --- ArcGIS classification: rename label if "match Esri" present ---
  const agentDb = client(5438, 'rwptms_agent');
  await agentDb.connect();
  const apps = await agentDb.query(
    `SELECT id, organization_id, app_name, category, match_pattern
     FROM app_classifications
     WHERE app_name ILIKE '%arcgis%' OR match_pattern ILIKE '%esri%'`,
  );
  backup.appClassifications = apps.rows;
  const renameTargets = apps.rows.filter(
    (r: { app_name: string }) =>
      /match\s*esri/i.test(r.app_name) || r.app_name === 'ArcGIS (match Esri)',
  );
  for (const row of renameTargets) {
    inverseSql.push(
      `UPDATE app_classifications SET app_name = '${String(row.app_name).replace(/'/g, "''")}' WHERE id = '${row.id}';`,
    );
  }
  if (APPLY && renameTargets.length) {
    const ids = renameTargets.map((r: { id: string }) => r.id);
    const r = await agentDb.query(
      `UPDATE app_classifications SET app_name = 'ArcGIS'
       WHERE id = ANY($1::uuid[])
       RETURNING id, app_name`,
      [ids],
    );
    backup.appClassificationsRenamed = r.rows;
    console.log(`Renamed ${r.rowCount} app classification(s) to ArcGIS`);
  } else {
    console.log(
      `[dry-run] ArcGIS rows found=${apps.rows.length}, rename candidates=${renameTargets.length}`,
    );
  }
  await agentDb.end();

  // --- Users: document only (distinct emails) ---
  const usersDb = client(5434, 'rwptms_users');
  await usersDb.connect();
  const users = await usersDb.query(
    `SELECT id, email, first_name, last_name, status
     FROM users
     WHERE LOWER(TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,''))) LIKE '%ahmed%badawy%'`,
  );
  backup.duplicateNameUsers = users.rows;
  backup.userNote =
    'Three accounts share a display name but have distinct emails. No deactivate/merge applied. Pick a canonical id manually if needed.';
  console.log(
    `Users named like ahmed badawy: ${users.rows.length} (no auto-merge)`,
  );
  await usersDb.end();

  const backupPath = join(OUT, `cleanup-${stamp}.json`);
  const sqlPath = join(OUT, `cleanup-${stamp}-inverse.sql`);
  writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  writeFileSync(sqlPath, inverseSql.join('\n') + '\n');
  console.log(`Backup: ${backupPath}`);
  console.log(`Inverse SQL: ${sqlPath}`);
  if (!APPLY) {
    console.log('Re-run with --apply --approved-by=<name> to execute.');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
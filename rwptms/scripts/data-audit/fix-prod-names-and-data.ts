/**
 * Production-oriented data fixes (BE-10, BE-12, FE-11).
 *
 * Dry-run: npx tsx scripts/data-audit/fix-prod-names-and-data.ts
 * Apply:   npx tsx scripts/data-audit/fix-prod-names-and-data.ts --apply
 *
 * Env: USERS_DB_URL, TASKS_DB_URL (or defaults for local compose ports).
 */
import pg from 'pg';

const APPLY = process.argv.includes('--apply');

const USERS = {
  ahmedbadweet: {
    id: '2784b47f-e728-45ac-840c-9daae8033ade',
    firstName: 'Ahmed',
    lastName: 'Sobhy',
  },
  ahmedbadwee2: {
    id: '937605c6-3c87-4f9a-a793-24970bc96493',
    firstName: 'Ahmed',
    lastName: 'Adam',
  },
};

function clientFromEnv(urlKey: string, port: number, database: string) {
  const url = process.env[urlKey];
  if (url) return new pg.Client({ connectionString: url });
  return new pg.Client({
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? port),
    user: process.env.PGUSER ?? 'rwptms',
    password: process.env.PGPASSWORD ?? 'rwptms_secret',
    database,
  });
}

function titleCaseToken(token: string): string {
  const t = token.trim();
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

function titleCaseName(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map(titleCaseToken)
    .join(' ');
}

async function main() {
  const usersDb = clientFromEnv('USERS_DB_URL', 5433, 'rwptms_users');
  const tasksDb = clientFromEnv('TASKS_DB_URL', 5436, 'rwptms_tasks');
  await usersDb.connect();
  await tasksDb.connect();

  console.log(`Mode: ${APPLY ? 'APPLY' : 'dry-run'}`);

  for (const row of Object.values(USERS)) {
    const before = await usersDb.query(
      `SELECT id, email, first_name, last_name FROM users WHERE id = $1`,
      [row.id],
    );
    console.log('BE-10 rename target:', before.rows[0] ?? row.id);
    if (APPLY && before.rows.length) {
      await usersDb.query(
        `UPDATE users SET first_name = $2, last_name = $3, updated_at = now() WHERE id = $1`,
        [row.id, row.firstName, row.lastName],
      );
    }
  }

  const names = await usersDb.query(`
    SELECT id, first_name, last_name FROM users
    WHERE first_name = LOWER(first_name) OR last_name = LOWER(last_name)
    OR (first_name ~ '^[a-z]' AND first_name !~ '^[A-Z]')
  `);
  console.log(`FE-11 candidates: ${names.rows.length}`);
  for (const u of names.rows) {
    const fn = titleCaseName(u.first_name ?? '');
    const ln = titleCaseName(u.last_name ?? '');
    if (fn !== u.first_name || ln !== u.last_name) {
      console.log(`  ${u.id}: ${u.first_name} ${u.last_name} -> ${fn} ${ln}`);
      if (APPLY) {
        await usersDb.query(
          `UPDATE users SET first_name = $2, last_name = $3, updated_at = now() WHERE id = $1`,
          [u.id, fn, ln],
        );
      }
    }
  }

  const lorem = await tasksDb.query(
    `SELECT id, title FROM issues
     WHERE deleted_at IS NULL AND (
       title ILIKE '%Autem in sed laudant%'
       OR title ILIKE '%lorem%ipsum%'
     )`,
  );
  console.log(`BE-12 lorem tasks: ${lorem.rows.length}`);
  for (const t of lorem.rows) {
    console.log(`  soft-delete ${t.id}: ${t.title}`);
    if (APPLY) {
      await tasksDb.query(
        `UPDATE issues SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`,
        [t.id],
      );
    }
  }

  await usersDb.end();
  await tasksDb.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
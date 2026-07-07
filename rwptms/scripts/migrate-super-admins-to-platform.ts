#!/usr/bin/env tsx
/**
 * One-time migration: copy existing `super_admin` users into `platform_operators`.
 *
 * Steps:
 *   1. Read all users with role = 'super_admin' from user-svc DB.
 *   2. Look up their password hash in auth-svc DB (by email).
 *   3. Insert into platform_operators in platform DB.
 *   4. Demote user-svc row to 'org_admin'.
 *   5. Log results.
 *
 * Usage:
 *   USER_DB_URL=postgresql://... AUTH_DB_URL=postgresql://... PLATFORM_DB_URL=postgresql://... \
 *     pnpm tsx scripts/migrate-super-admins-to-platform.ts [--dry-run]
 *
 * Always run --dry-run first to verify which accounts will be migrated.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

dotenv.config();

const DRY_RUN = process.argv.includes('--dry-run');

async function main() {
  const userDs = new DataSource({
    type: 'postgres',
    url: process.env.USER_DB_URL ?? 'postgresql://rwptms:rwptms_secret@localhost:5434/rwptms_user',
    synchronize: false,
  });

  const authDs = new DataSource({
    type: 'postgres',
    url: process.env.AUTH_DB_URL ?? 'postgresql://rwptms:rwptms_secret@localhost:5433/rwptms_auth',
    synchronize: false,
  });

  const platformDs = new DataSource({
    type: 'postgres',
    url: process.env.PLATFORM_DB_URL ?? 'postgresql://rwptms:rwptms_secret@localhost:5456/rwptms_platform',
    synchronize: false,
  });

  await Promise.all([userDs.initialize(), authDs.initialize(), platformDs.initialize()]);
  console.log('Connected to all databases.\n');

  // 1. Find super_admin users
  const superAdmins = await userDs.query<{
    id: string;
    email: string;
    first_name: string;
    last_name: string;
    organization_id: string;
  }[]>(
    `SELECT id, email, first_name, last_name, organization_id FROM users WHERE role = 'super_admin' ORDER BY created_at`,
  );

  if (superAdmins.length === 0) {
    console.log('No super_admin users found. Nothing to migrate.');
    await cleanup(userDs, authDs, platformDs);
    return;
  }

  console.log(`Found ${superAdmins.length} super_admin user(s):\n`);

  const results: { email: string; status: string; operatorId?: string }[] = [];

  for (const sa of superAdmins) {
    console.log(`  → ${sa.email} (userId: ${sa.id})`);

    // 2. Get auth password hash
    const authRows = await authDs.query<{ id: string; password_hash: string }[]>(
      `SELECT id, password_hash FROM auth_users WHERE email = $1 LIMIT 1`,
      [sa.email.toLowerCase()],
    );

    if (authRows.length === 0) {
      console.log(`    ✗ No auth_user found for ${sa.email} — skipping`);
      results.push({ email: sa.email, status: 'skipped (no auth record)' });
      continue;
    }

    const authUser = authRows[0];

    // 3. Check if already in platform_operators
    const existing = await platformDs.query<{ id: string }[]>(
      `SELECT id FROM platform_operators WHERE email = $1 LIMIT 1`,
      [sa.email.toLowerCase()],
    );

    if (existing.length > 0) {
      console.log(`    ℹ Already exists in platform_operators — skipping`);
      results.push({ email: sa.email, status: 'skipped (already in platform_operators)', operatorId: existing[0].id });
    } else if (!DRY_RUN) {
      // 3. Insert into platform_operators
      const inserted = await platformDs.query<{ id: string }[]>(
        `INSERT INTO platform_operators (email, password_hash, first_name, last_name, role, status)
         VALUES ($1, $2, $3, $4, 'platform_admin', 'active')
         RETURNING id`,
        [
          sa.email.toLowerCase(),
          authUser.password_hash,
          sa.first_name ?? '',
          sa.last_name ?? '',
        ],
      );
      console.log(`    ✓ Created platform_operator ${inserted[0].id}`);
      results.push({ email: sa.email, status: 'migrated', operatorId: inserted[0].id });
    } else {
      console.log(`    [DRY RUN] Would insert platform_operator for ${sa.email}`);
      results.push({ email: sa.email, status: 'dry-run: would migrate' });
    }

    // 4. Demote user-svc row to org_admin
    if (!DRY_RUN) {
      await userDs.query(
        `UPDATE users SET role = 'org_admin' WHERE id = $1`,
        [sa.id],
      );
      console.log(`    ✓ Demoted user ${sa.id} to org_admin`);
    } else {
      console.log(`    [DRY RUN] Would demote user ${sa.id} to org_admin`);
    }
  }

  console.log('\n── Migration Summary ──────────────────────────────');
  for (const r of results) {
    console.log(`  ${r.email}: ${r.status}${r.operatorId ? ` (operatorId: ${r.operatorId})` : ''}`);
  }

  if (DRY_RUN) {
    console.log('\nDry run complete — no changes were made.');
    console.log('Remove --dry-run flag to apply changes.');
  } else {
    console.log('\nMigration complete.');
  }

  await cleanup(userDs, authDs, platformDs);
}

async function cleanup(...dss: DataSource[]) {
  await Promise.all(dss.map((ds) => ds.destroy().catch(() => undefined)));
}

main().catch((err) => {
  console.error('\nMigration failed:', err.message ?? err);
  process.exit(1);
});

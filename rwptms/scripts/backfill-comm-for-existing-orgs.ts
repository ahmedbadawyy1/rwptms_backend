/**
 * Backfill comm-svc data for organizations that existed before auto-provisioning:
 * - #general and #announcements channels (if missing)
 * - All active users added as members
 * - Pairwise DM channels between active users (if missing)
 * Optional: --with-teams creates team channels for teams that have none yet.
 *
 * Usage (from repo root `rwptms/`):
 *   pnpm exec tsx scripts/backfill-comm-for-existing-orgs.ts
 *   pnpm exec tsx scripts/backfill-comm-for-existing-orgs.ts --dry-run
 *   pnpm exec tsx scripts/backfill-comm-for-existing-orgs.ts --org-id=<uuid>
 *   pnpm exec tsx scripts/backfill-comm-for-existing-orgs.ts --with-teams
 *
 * Env: USERS_DB_URL, COMM_DB_URL (see .env.example). Aliases: USER_DB_URL, COMM_DATABASE_URL.
 */
import * as dotenv from 'dotenv';
import path from 'path';
import { existsSync } from 'fs';
import { Client } from 'pg';
import { randomUUID } from 'crypto';

function loadEnvFiles(): void {
  const candidates = [
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../.env'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '.env'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      dotenv.config({ path: p, override: true });
    }
  }
  dotenv.config();
}

loadEnvFiles();

function pickUsersDbUrl(): string | undefined {
  const v = (k: string) => process.env[k]?.trim();
  return (
    v('USERS_DB_URL') ||
    v('USER_DB_URL') ||
    v('USERS_DATABASE_URL')
  );
}

function pickCommDbUrl(): string | undefined {
  const v = (k: string) => process.env[k]?.trim();
  return v('COMM_DB_URL') || v('COMM_DATABASE_URL');
}

const SYSTEM_UUID = '00000000-0000-0000-0000-000000000000';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function dmSlug(userId1: string, userId2: string): string {
  const sorted = [userId1, userId2].sort();
  return `dm-${sorted.join('-')}`.substring(0, 80);
}

function parseArgs(): { dryRun: boolean; orgId?: string; withTeams: boolean } {
  const dryRun = process.argv.includes('--dry-run');
  const withTeams = process.argv.includes('--with-teams');
  const orgArg = process.argv.find((a) => a.startsWith('--org-id='));
  const orgId = orgArg?.split('=')[1]?.trim() || undefined;
  return { dryRun, orgId, withTeams };
}

type UserRow = { id: string; role: string };

async function ensureChannel(
  comm: Client,
  params: {
    orgId: string;
    name: string;
    slug: string;
    type: string;
    teamId: string | null;
    isReadonly: boolean;
    dryRun: boolean,
  },
): Promise<string | null> {
  const existing = await comm.query<{ id: string }>(
    `SELECT id FROM channels WHERE organization_id = $1 AND slug = $2 AND is_archived = false`,
    [params.orgId, params.slug],
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }
  if (params.dryRun) {
    console.log(`  [dry-run] would create channel slug=${params.slug} type=${params.type}`);
    return randomUUID();
  }
  const ins = await comm.query<{ id: string }>(
    `INSERT INTO channels (
       organization_id, name, slug, description, type, team_id, is_readonly, is_archived, created_by, created_at, updated_at, ended_at
     ) VALUES ($1, $2, $3, NULL, $4::varchar, $5, $6, false, $7, NOW(), NOW(), NULL)
     RETURNING id`,
    [
      params.orgId,
      params.name,
      params.slug,
      params.type,
      params.teamId,
      params.isReadonly,
      SYSTEM_UUID,
    ],
  );
  return ins.rows[0]?.id ?? null;
}

async function ensureMember(
  comm: Client,
  channelId: string,
  userId: string,
  role: string,
  dryRun: boolean,
): Promise<void> {
  if (dryRun) {
    console.log(`  [dry-run] would add member ${userId} role=${role} to channel ${channelId}`);
    return;
  }
  await comm.query(
    `INSERT INTO channel_members (channel_id, user_id, role, last_read_at, is_muted, joined_at)
     VALUES ($1, $2, $3, NOW(), false, NOW())
     ON CONFLICT (channel_id, user_id) DO NOTHING`,
    [channelId, userId, role],
  );
}

function pickAnnouncementsOwner(users: UserRow[]): string {
  const admin = users.find((u) => u.role === 'org_admin' || u.role === 'super_admin');
  if (admin) return admin.id;
  const mgr = users.find((u) => u.role === 'manager');
  if (mgr) return mgr.id;
  return users[0]!.id;
}

async function main(): Promise<void> {
  const usersUrl = pickUsersDbUrl();
  const commUrl = pickCommDbUrl();
  if (!usersUrl || !commUrl) {
    console.error(
      'Missing database URLs. Set these in `rwptms/.env` (same as user-svc / comm-svc):\n' +
        '  USERS_DB_URL=postgresql://USER:PASS@HOST:5434/rwptms_users\n' +
        '  COMM_DB_URL=postgresql://USER:PASS@HOST:5443/rwptms_comm\n' +
        'Aliases accepted: USER_DB_URL, USERS_DATABASE_URL, COMM_DATABASE_URL.\n' +
        `Resolved: USERS=${usersUrl ? 'ok' : 'missing'} COMM=${commUrl ? 'ok' : 'missing'}`,
    );
    process.exit(1);
  }

  const { dryRun, orgId: onlyOrgId, withTeams } = parseArgs();
  console.log(
    `Backfill comm for existing orgs (dryRun=${dryRun}, orgId=${onlyOrgId ?? 'ALL'}, withTeams=${withTeams})`,
  );

  const usersDb = new Client({ connectionString: usersUrl });
  const commDb = new Client({ connectionString: commUrl });
  await usersDb.connect();
  await commDb.connect();

  try {
    const orgRes = await usersDb.query<{ id: string; name: string }>(
      onlyOrgId
        ? `SELECT id, name FROM organizations WHERE id = $1 AND is_active = true`
        : `SELECT id, name FROM organizations WHERE is_active = true ORDER BY created_at ASC`,
      onlyOrgId ? [onlyOrgId] : [],
    );

    if (orgRes.rows.length === 0) {
      console.log('No organizations to process.');
      return;
    }

    for (const org of orgRes.rows) {
      console.log(`\n--- Org ${org.name} (${org.id}) ---`);

      const ures = await usersDb.query<UserRow>(
        `SELECT id, role FROM users WHERE organization_id = $1 AND status = 'active' ORDER BY created_at ASC`,
        [org.id],
      );
      const activeUsers = ures.rows;
      if (activeUsers.length === 0) {
        console.log('  No active users; skip.');
        continue;
      }
      const userIds = activeUsers.map((u) => u.id);

      const generalId = await ensureChannel(commDb, {
        orgId: org.id,
        name: 'general',
        slug: 'general',
        type: 'general',
        teamId: null,
        isReadonly: false,
        dryRun,
      });
      const annId = await ensureChannel(commDb, {
        orgId: org.id,
        name: 'announcements',
        slug: 'announcements',
        type: 'general',
        teamId: null,
        isReadonly: true,
        dryRun,
      });

      if (!generalId || !annId) {
        console.error('  Failed to resolve general/announcements channel ids.');
        continue;
      }

      for (const uid of userIds) {
        await ensureMember(commDb, generalId, uid, 'member', dryRun);
      }

      const ownerId = pickAnnouncementsOwner(activeUsers);
      for (const uid of userIds) {
        const role = uid === ownerId ? 'owner' : 'member';
        await ensureMember(commDb, annId, uid, role, dryRun);
      }

      let dmPairs = 0;
      for (let i = 0; i < userIds.length; i++) {
        for (let j = i + 1; j < userIds.length; j++) {
          const a = userIds[i]!;
          const b = userIds[j]!;
          const slug = dmSlug(a, b);
          const dmChannelId = await ensureChannel(commDb, {
            orgId: org.id,
            name: slug,
            slug,
            type: 'direct',
            teamId: null,
            isReadonly: false,
            dryRun,
          });
          if (dmChannelId) {
            await ensureMember(commDb, dmChannelId, a, 'member', dryRun);
            await ensureMember(commDb, dmChannelId, b, 'member', dryRun);
            dmPairs++;
          }
        }
      }
      console.log(`  general + announcements + ${dmPairs} DM pair(s) ensured.`);

      if (withTeams) {
        const teams = await usersDb.query<{ id: string; name: string; manager_id: string | null }>(
          `SELECT id, name, manager_id FROM teams WHERE organization_id = $1 ORDER BY created_at ASC`,
          [org.id],
        );
        for (const team of teams.rows) {
          const existing = await commDb.query<{ id: string }>(
            `SELECT id FROM channels WHERE team_id = $1 AND is_archived = false LIMIT 1`,
            [team.id],
          );
          if (existing.rows[0]) {
            console.log(`  team ${team.name}: channel already exists, skip.`);
            continue;
          }
          const base = `team-${slugify(team.name)}`;
          const chId = await ensureChannel(commDb, {
            orgId: org.id,
            name: base,
            slug: base,
            type: 'team',
            teamId: team.id,
            isReadonly: false,
            dryRun,
          });
          if (!chId) continue;

          const members = await usersDb.query<{ user_id: string }>(
            `SELECT user_id FROM team_members WHERE team_id = $1`,
            [team.id],
          );
          const memberIds = new Set<string>();
          for (const r of members.rows) memberIds.add(r.user_id);
          if (team.manager_id) memberIds.add(team.manager_id);

          for (const uid of memberIds) {
            const isMgr = team.manager_id === uid;
            const role = isMgr ? 'manager' : 'member';
            await ensureMember(commDb, chId, uid, role, dryRun);
          }
          console.log(`  team ${team.name}: channel created (${memberIds.size} members).`);
        }
      }
    }

    console.log('\nDone.');
  } finally {
    await usersDb.end();
    await commDb.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

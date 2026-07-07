/**
 * Backfill billing subscriptions for organizations that existed before the SaaS billing feature.
 *
 * For each org without an org_subscriptions row:
 *  - Resolves the target plan slug (default: free)
 *  - Inserts an org_subscriptions row with status=active
 *  - Sets seats_used = current active user count, seats_purchased = max(count, plan.min_seats)
 *
 * Flags:
 *   --dry-run                 Print intended actions only; no writes
 *   --org-id=<uuid>           Process a single org
 *   --plan=free|team|business Default plan for orgs without a subscription (default: free)
 *   --grandfather-business    Map orgs with monitor.agent usage → Business plan
 *   --csv=<path>              CSV override: orgId,planSlug,seats,customPricePerSeat
 *
 * Usage (from rwptms/ directory):
 *   pnpm backfill:billing-orgs
 *   pnpm backfill:billing-orgs -- --dry-run
 *   pnpm backfill:billing-orgs -- --plan=team --grandfather-business
 *   pnpm backfill:billing-orgs -- --org-id=<uuid> --plan=business
 *
 * Env: USERS_DB_URL, BILLING_DB_URL (see .env.example).
 */
import * as dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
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
    if (fs.existsSync(p)) {
      dotenv.config({ path: p, override: true });
    }
  }
  dotenv.config();
}

loadEnvFiles();

function pickUsersDbUrl(): string | undefined {
  const v = (k: string) => process.env[k]?.trim();
  return v('USERS_DB_URL') || v('USER_DB_URL') || v('USERS_DATABASE_URL');
}

function pickBillingDbUrl(): string | undefined {
  const v = (k: string) => process.env[k]?.trim();
  return v('BILLING_DB_URL') || v('BILLING_DATABASE_URL');
}

interface CliArgs {
  dryRun: boolean;
  orgId?: string;
  defaultPlan: string;
  grandfatherBusiness: boolean;
  csvPath?: string;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const grandfatherBusiness = args.includes('--grandfather-business');
  const orgArg = args.find((a) => a.startsWith('--org-id='));
  const planArg = args.find((a) => a.startsWith('--plan='));
  const csvArg = args.find((a) => a.startsWith('--csv='));
  return {
    dryRun,
    orgId: orgArg?.split('=')[1]?.trim(),
    defaultPlan: planArg?.split('=')[1]?.trim() ?? 'free',
    grandfatherBusiness,
    csvPath: csvArg?.split('=').slice(1).join('=').trim(),
  };
}

interface CsvOverride {
  orgId: string;
  planSlug: string;
  seats: number;
  customPricePerSeat?: string;
}

function loadCsv(csvPath: string): Map<string, CsvOverride> {
  const overrides = new Map<string, CsvOverride>();
  const lines = fs.readFileSync(csvPath, 'utf-8').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('orgId')) continue;
    const [orgId, planSlug, seatsStr, customPricePerSeat] = line.split(',');
    if (!orgId || !planSlug) continue;
    overrides.set(orgId.trim(), {
      orgId: orgId.trim(),
      planSlug: planSlug.trim(),
      seats: parseInt(seatsStr ?? '1', 10) || 1,
      customPricePerSeat: customPricePerSeat?.trim() || undefined,
    });
  }
  return overrides;
}

interface OrgRow {
  id: string;
  name: string;
  slug: string;
}

interface PlanRow {
  id: string;
  slug: string;
  min_seats: number;
}

async function main(): Promise<void> {
  const usersUrl = pickUsersDbUrl();
  const billingUrl = pickBillingDbUrl();

  if (!usersUrl || !billingUrl) {
    console.error(
      'Missing database URLs. Set these in rwptms/.env:\n' +
        '  USERS_DB_URL=postgresql://USER:PASS@HOST:5434/rwptms_users\n' +
        '  BILLING_DB_URL=postgresql://USER:PASS@HOST:5455/rwptms_billing\n' +
        `Resolved: USERS=${usersUrl ? 'ok' : 'MISSING'} BILLING=${billingUrl ? 'ok' : 'MISSING'}`,
    );
    process.exit(1);
  }

  const args = parseArgs();
  console.log(
    `Billing backfill started — dryRun=${args.dryRun} plan=${args.defaultPlan} ` +
      `grandfather=${args.grandfatherBusiness} orgId=${args.orgId ?? 'ALL'} csv=${args.csvPath ?? 'none'}`,
  );

  const csvOverrides: Map<string, CsvOverride> = args.csvPath
    ? loadCsv(args.csvPath)
    : new Map();

  const usersDb = new Client({ connectionString: usersUrl });
  const billingDb = new Client({ connectionString: billingUrl });
  await usersDb.connect();
  await billingDb.connect();

  try {
    // Load all plan rows (we need id lookups)
    const planRes = await billingDb.query<PlanRow>(`SELECT id, slug, min_seats FROM plans WHERE is_active = true`);
    if (planRes.rows.length === 0) {
      console.error(
        'No active plans found in billing DB. Run the seed first:\n' +
          '  pnpm migration:run:billing-svc && pnpm start:dev:billing-svc  # seed runs on boot',
      );
      process.exit(1);
    }
    const planBySlug = new Map<string, PlanRow>(planRes.rows.map((p) => [p.slug, p]));

    function resolvePlan(slug: string): PlanRow {
      const p = planBySlug.get(slug);
      if (!p) {
        const available = [...planBySlug.keys()].join(', ');
        throw new Error(`Plan "${slug}" not found. Available: ${available}`);
      }
      return p;
    }

    // Load orgs
    const orgRes = await usersDb.query<OrgRow>(
      args.orgId
        ? `SELECT id, name, slug FROM organizations WHERE id = $1 AND is_active = true`
        : `SELECT id, name, slug FROM organizations WHERE is_active = true ORDER BY created_at ASC`,
      args.orgId ? [args.orgId] : [],
    );

    if (orgRes.rows.length === 0) {
      console.log('No active organizations found.');
      return;
    }

    let created = 0;
    let skipped = 0;

    for (const org of orgRes.rows) {
      console.log(`\n--- Org "${org.name}" (${org.id}) ---`);

      // Check if subscription already exists
      const existingRes = await billingDb.query<{ id: string }>(
        `SELECT id FROM org_subscriptions WHERE org_id = $1`,
        [org.id],
      );
      if (existingRes.rows.length > 0) {
        console.log(`  Already has subscription (${existingRes.rows[0]!.id}); skip.`);
        skipped++;
        continue;
      }

      // Resolve active user count
      const userCountRes = await usersDb.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM users WHERE organization_id = $1 AND status = 'active'`,
        [org.id],
      );
      const activeUsers = parseInt(userCountRes.rows[0]?.count ?? '0', 10);

      // Determine plan to assign
      let targetPlanSlug = args.defaultPlan;

      // CSV override wins
      const csvRow = csvOverrides.get(org.id);
      if (csvRow) {
        targetPlanSlug = csvRow.planSlug;
        console.log(`  CSV override → plan=${csvRow.planSlug} seats=${csvRow.seats}`);
      } else if (args.grandfatherBusiness) {
        // Heuristic: orgs that had desktop agent usage get business plan
        const agentRes = await usersDb.query<{ plan: string | null }>(
          `SELECT plan FROM organizations WHERE id = $1`,
          [org.id],
        );
        const legacyPlan: string | null = agentRes.rows[0]?.plan ?? null;
        if (legacyPlan && legacyPlan !== 'free') {
          targetPlanSlug = 'business';
          console.log(`  Grandfather: legacy plan field="${legacyPlan}" → business`);
        }
      }

      const plan = resolvePlan(targetPlanSlug);
      const seats = csvRow?.seats ?? Math.max(activeUsers, plan.min_seats, 1);
      const customPrice = csvRow?.customPricePerSeat;

      console.log(
        `  Creating subscription: plan=${plan.slug} (${plan.id}) seats_used=${activeUsers} seats_purchased=${seats}${customPrice ? ` customPrice=${customPrice}` : ''}`,
      );

      if (args.dryRun) {
        console.log(`  [dry-run] would insert org_subscriptions row — skipping DB write.`);
        created++;
        continue;
      }

      await billingDb.query(
        `INSERT INTO org_subscriptions (
          id, org_id, plan_id, billing_interval, price_per_seat, custom_price_per_seat,
          status, seats_purchased, seats_used, created_at, updated_at
        ) VALUES ($1, $2, $3, 'monthly', '0.00', $4, 'active', $5, $6, NOW(), NOW())`,
        [
          randomUUID(),
          org.id,
          plan.id,
          customPrice ?? null,
          seats,
          activeUsers,
        ],
      );

      console.log(`  Done.`);
      created++;
    }

    console.log(
      `\nBackfill complete. created=${created} skipped=${skipped} (dryRun=${args.dryRun}).`,
    );
    if (args.dryRun) {
      console.log('Run without --dry-run to apply changes.');
    }
  } finally {
    await usersDb.end();
    await billingDb.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

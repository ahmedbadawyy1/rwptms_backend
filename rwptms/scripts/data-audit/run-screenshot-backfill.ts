/**
 * Paginated SCREENSHOT.BACKFILL_OBJECTS for every org that has screenshots.
 * Requires screenshot-svc running (NATS).
 *
 *   npx tsx scripts/data-audit/run-screenshot-backfill.ts
 */
import { connect, StringCodec } from 'nats';
import pg from 'pg';

const sc = StringCodec();

async function listOrgIds(): Promise<string[]> {
  const client = new pg.Client({
    host: 'localhost',
    port: 5439,
    user: 'rwptms',
    password: 'rwptms_secret',
    database: 'rwptms_screenshots',
  });
  await client.connect();
  const res = await client.query(
    `SELECT DISTINCT organization_id::text AS id
     FROM screenshots
     WHERE organization_id IS NOT NULL
       AND status IN ('uploaded', 'pending')
     ORDER BY 1`,
  );
  await client.end();
  return res.rows.map((r: { id: string }) => r.id);
}

async function backfillOrg(
  nc: Awaited<ReturnType<typeof connect>>,
  orgId: string,
): Promise<{ processed: number; updated: number; missing: number; thumbs: number }> {
  let afterId: string | undefined;
  let processed = 0;
  let updated = 0;
  let missing = 0;
  let thumbs = 0;
  let pages = 0;

  for (;;) {
    const payload = {
      orgId,
      limit: 100,
      afterId,
      callerService: 'gateway',
    };
    const msg = await nc.request(
      'screenshot.backfill_objects',
      sc.encode(JSON.stringify(payload)),
      { timeout: 120_000 },
    );
    const body = JSON.parse(sc.decode(msg.data)) as {
      processed?: number;
      updated?: number;
      missing?: number;
      thumbsCreated?: number;
      lastId?: string | null;
      hasMore?: boolean;
      error?: { code?: string; message?: string };
    };
    if (body?.error) {
      throw new Error(`${body.error.code}: ${body.error.message}`);
    }
    processed += body.processed ?? 0;
    updated += body.updated ?? 0;
    missing += body.missing ?? 0;
    thumbs += body.thumbsCreated ?? 0;
    pages += 1;
    if (!body.hasMore || !body.lastId) break;
    afterId = body.lastId;
    if (pages > 2000) break;
  }
  return { processed, updated, missing, thumbs };
}

async function main() {
  const orgs = await listOrgIds();
  console.log(`Orgs with screenshots: ${orgs.length}`);
  if (orgs.length === 0) return;

  const nc = await connect({
    servers: process.env.NATS_URL ?? 'nats://localhost:4222',
  });

  const summary: Record<string, unknown>[] = [];
  for (const orgId of orgs) {
    process.stdout.write(`Backfill org ${orgId}… `);
    try {
      const r = await backfillOrg(nc, orgId);
      console.log(
        `processed=${r.processed} updated=${r.updated} missing=${r.missing} thumbs=${r.thumbs}`,
      );
      summary.push({ orgId, ...r, ok: true });
    } catch (err) {
      console.log(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
      summary.push({
        orgId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await nc.drain();
  console.log(JSON.stringify({ summary }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
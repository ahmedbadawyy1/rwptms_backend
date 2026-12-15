/**
 * Direct screenshot backfill (Postgres + MinIO) — no NATS.
 * Marks missing objects, fills file_size, regenerates thumbs when source exists.
 *
 *   npx tsx scripts/data-audit/backfill-screenshots-direct.ts [--org=<uuid>] [--limit=500]
 */
import {
  S3Client,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { Readable } from 'stream';
import pg from 'pg';
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const ORG =
  process.argv.find((a) => a.startsWith('--org='))?.split('=')[1] ??
  '3aecc847-7d33-4c9d-9d26-63feefde366f';
const LIMIT = Number(
  process.argv.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? '2000',
);
const BATCH = 100;

const bucket = process.env.MINIO_BUCKET ?? process.env.S3_BUCKET ?? 'rwptms';
const endpoint =
  process.env.MINIO_ENDPOINT ?? process.env.S3_ENDPOINT ?? 'http://localhost:9000';
const accessKey =
  process.env.MINIO_ACCESS_KEY ?? process.env.S3_ACCESS_KEY ?? 'minioadmin';
const secretKey =
  process.env.MINIO_SECRET_KEY ?? process.env.S3_SECRET_KEY ?? 'minioadmin';

const s3 = new S3Client({
  endpoint,
  region: process.env.S3_REGION ?? 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
});

async function streamToBuffer(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function headSize(key: string): Promise<number | null> {
  try {
    const res = await s3.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    return res.ContentLength ?? null;
  } catch {
    return null;
  }
}

async function main() {
  const client = new pg.Client({
    host: 'localhost',
    port: 5439,
    user: 'rwptms',
    password: 'rwptms_secret',
    database: 'rwptms_screenshots',
  });
  await client.connect();

  let afterId: string | null = null;
  let scanned = 0;
  let updated = 0;
  let missing = 0;
  let thumbs = 0;
  const sampleMissing: string[] = [];

  console.log(`Backfill org=${ORG} endpoint=${endpoint} bucket=${bucket}`);

  while (scanned < LIMIT) {
    const take = Math.min(BATCH, LIMIT - scanned);
    const res = await client.query(
      `SELECT id, storage_path, thumbnail_path, file_size, status
       FROM screenshots
       WHERE organization_id = $1
         AND status IN ('uploaded', 'pending')
         AND ($2::uuid IS NULL OR id > $2)
       ORDER BY id ASC
       LIMIT $3`,
      [ORG, afterId, take],
    );
    if (res.rows.length === 0) break;

    for (const row of res.rows) {
      scanned += 1;
      afterId = row.id;
      const path = row.storage_path as string | null;
      if (!path) {
        await client.query(
          `UPDATE screenshots SET status = 'missing_object' WHERE id = $1`,
          [row.id],
        );
        missing += 1;
        continue;
      }
      const size = await headSize(path);
      if (size == null) {
        await client.query(
          `UPDATE screenshots SET status = 'missing_object' WHERE id = $1`,
          [row.id],
        );
        missing += 1;
        if (sampleMissing.length < 5) sampleMissing.push(path);
        continue;
      }

      const patches: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (!row.file_size) {
        patches.push(`file_size = $${i++}`);
        params.push(String(size));
      }

      let thumbPath = row.thumbnail_path as string | null;
      if (!thumbPath && path.endsWith('.webp')) {
        thumbPath = path.replace(/\.webp$/, '-thumb.webp');
      }
      if (thumbPath) {
        const thumbOk = (await headSize(thumbPath)) != null;
        if (!thumbOk) {
          try {
            const obj = await s3.send(
              new GetObjectCommand({ Bucket: bucket, Key: path }),
            );
            const buf = await streamToBuffer(obj.Body as Readable);
            const thumbBuf = await sharp(buf)
              .resize(320, 180, { fit: 'cover' })
              .webp({ quality: 50 })
              .toBuffer();
            await s3.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: thumbPath,
                Body: thumbBuf,
                ContentType: 'image/webp',
              }),
            );
            patches.push(`thumbnail_path = $${i++}`);
            params.push(thumbPath);
            thumbs += 1;
          } catch {
            /* leave without thumb */
          }
        } else if (!row.thumbnail_path) {
          patches.push(`thumbnail_path = $${i++}`);
          params.push(thumbPath);
        }
      }

      if (patches.length) {
        params.push(row.id);
        await client.query(
          `UPDATE screenshots SET ${patches.join(', ')} WHERE id = $${i}`,
          params,
        );
        updated += 1;
      }
    }
    process.stdout.write(
      `\r scanned=${scanned} updated=${updated} missing=${missing} thumbs=${thumbs}`,
    );
  }

  console.log(
    `\nDone. scanned=${scanned} updated=${updated} missing=${missing} thumbs=${thumbs}`,
  );
  if (sampleMissing.length) {
    console.log('Sample missing keys:', sampleMissing);
  }

  const counts = await client.query(
    `SELECT status, COUNT(*)::int AS n FROM screenshots
     WHERE organization_id = $1 GROUP BY status ORDER BY 1`,
    [ORG],
  );
  console.log('Status counts:', counts.rows);

  // Best-effort storage snapshot via billing DB
  const sum = await client.query(
    `SELECT COALESCE(SUM(CAST(file_size AS BIGINT)), 0)::text AS total
     FROM screenshots WHERE organization_id = $1 AND status = 'uploaded'`,
    [ORG],
  );
  const totalBytes = Number(sum.rows[0]?.total ?? 0);
  await client.end();

  try {
    const billing = new pg.Client({
      host: 'localhost',
      port: 5455,
      user: 'rwptms',
      password: 'rwptms_secret',
      database: 'rwptms_billing',
    });
    await billing.connect();
    await billing.query(
      `INSERT INTO org_usage_snapshots (id, org_id, metric, used, period_start, period_end, updated_at)
       VALUES (gen_random_uuid(), $1, 'storage_bytes', $2, NULL, NULL, now())
       ON CONFLICT DO NOTHING`,
      [ORG, totalBytes],
    );
    // Prefer update existing null-period row
    const up = await billing.query(
      `UPDATE org_usage_snapshots SET used = $2, updated_at = now()
       WHERE org_id = $1 AND metric = 'storage_bytes' AND period_start IS NULL
       RETURNING id, used`,
      [ORG, totalBytes],
    );
    if (up.rowCount === 0) {
      await billing.query(
        `INSERT INTO org_usage_snapshots (id, org_id, metric, used, period_start, period_end, updated_at)
         VALUES (gen_random_uuid(), $1, 'storage_bytes', $2, NULL, NULL, now())`,
        [ORG, totalBytes],
      );
    }
    await billing.end();
    console.log(
      `storage_bytes snapshot = ${totalBytes} (${(totalBytes / 1024 / 1024 / 1024).toFixed(2)} GB)`,
    );
  } catch (err) {
    console.warn(
      'Billing snapshot update skipped:',
      err instanceof Error ? err.message : err,
    );
  }

  const outDir = join(__dirname, '../../docs/ops/data-audit');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, `backfill-screenshots-${Date.now()}.json`),
    JSON.stringify(
      {
        orgId: ORG,
        scanned,
        updated,
        missing,
        thumbs,
        totalBytes,
        sampleMissing,
        statusCounts: counts.rows,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
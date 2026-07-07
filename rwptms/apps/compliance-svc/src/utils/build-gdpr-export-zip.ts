import { ZipArchive } from 'archiver';
import { PassThrough } from 'stream';

/** Build a zip buffer containing per-service JSON files plus manifest.json. */
export async function buildGdprExportZip(
  sources: ReadonlyArray<readonly [string, unknown]>,
  exportedAt: string,
): Promise<Buffer> {
  const manifest = {
    exportedAt,
    sources: sources.map(([key]) => key),
    format: 'gdpr-export-v1',
  };

  return new Promise((resolve, reject) => {
    const passthrough = new PassThrough();
    const chunks: Buffer[] = [];
    passthrough.on('data', (chunk: Buffer) => chunks.push(chunk));
    passthrough.on('end', () => resolve(Buffer.concat(chunks)));
    passthrough.on('error', reject);

    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('error', reject);
    archive.pipe(passthrough);

    for (const [key, data] of sources) {
      archive.append(JSON.stringify(data, null, 2), {
        name: `${key}.json`,
      });
    }
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    void archive.finalize();
  });
}

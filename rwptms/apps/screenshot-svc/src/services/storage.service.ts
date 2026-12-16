import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  HeadObjectCommand,
  GetObjectCommand,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import type { Readable } from 'stream';
import { createHmac } from 'crypto';
import {
  getConfigValue,
  getRequiredConfig,
  getScreenshotSigningKey,
  resolveS3Config,
} from '@rwptms/shared';

@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly signingKey: string;
  private readonly baseUrl: string;

  constructor(private config: ConfigService) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    this.signingKey = getScreenshotSigningKey(this.config);
    this.baseUrl =
      getConfigValue(this.config, 'SCREENSHOT_PUBLIC_BASE_URL') ??
      getConfigValue(this.config, 'PUBLIC_API_URL') ??
      getConfigValue(this.config, 'GATEWAY_URL') ??
      getRequiredConfig(this.config, 'GATEWAY_URL', {
        productionOnly: true,
        fallback: 'http://localhost:3000',
      });
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  /**
   * Upload buffer to S3.
   */
  async uploadToS3(
    buffer: Buffer,
    path: string,
    metadata?: Record<string, string>,
  ): Promise<void> {
    const input: PutObjectCommandInput = {
      Bucket: this.bucket,
      Key: path,
      Body: buffer,
      ContentType: 'image/webp',
      Metadata: metadata ?? {},
      ServerSideEncryption: 'AES256',
    };
    await this.s3.send(new PutObjectCommand(input));
  }

  /**
   * Delete file from S3.
   */
  async deleteFromS3(storagePath: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: storagePath }),
    );
  }

  async headObjectSize(storagePath: string): Promise<number | null> {
    try {
      const res = await this.s3.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: storagePath }),
      );
      return res.ContentLength ?? null;
    } catch {
      return null;
    }
  }

  async getObjectBuffer(storagePath: string): Promise<Buffer | null> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: storagePath }),
      );
      const body = res.Body;
      if (!body) return null;
      const chunks: Buffer[] = [];
      for await (const chunk of body as Readable) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch {
      return null;
    }
  }

  /** List all object keys under a prefix (paginated). */
  async listKeysWithPrefix(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const res = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          MaxKeys: 1000,
          ContinuationToken: continuationToken,
        }),
      );
      for (const obj of res.Contents ?? []) {
        if (obj.Key) keys.push(obj.Key);
      }
      continuationToken = res.IsTruncated
        ? res.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return keys;
  }

  /**
   * Generate signed URL for download.
   * URL format: /v1/screenshots/serve?path={encoded}&sig={hmac}&exp={timestamp}&uid={userId}
   */
  generateSignedUrl(
    storagePath: string,
    userId: string,
    ttlSeconds = 300,
  ): string {
    const exp = Date.now() + ttlSeconds * 1000;
    const payload = JSON.stringify({ path: storagePath, userId, exp });
    const sig = createHmac('sha256', this.signingKey)
      .update(payload)
      .digest('hex');
    const pathEnc = encodeURIComponent(storagePath);
    return `${this.baseUrl}/v1/screenshots/serve?path=${pathEnc}&sig=${sig}&exp=${exp}&uid=${userId}`;
  }
}

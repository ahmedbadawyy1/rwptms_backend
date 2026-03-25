import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import { createHmac } from 'crypto';

@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly signingKey: string;
  private readonly baseUrl: string;

  constructor(private config: ConfigService) {
    const endpoint =
      this.config.get<string>('S3_ENDPOINT') ??
      this.config.get<string>('MINIO_ENDPOINT');
    const port = this.config.get<number>('MINIO_PORT') ?? 9000;
    const region =
      this.config.get<string>('AWS_REGION') ??
      this.config.get<string>('S3_REGION') ??
      'us-east-1';
    const accessKey =
      this.config.get<string>('AWS_ACCESS_KEY_ID') ??
      this.config.get<string>('MINIO_ACCESS_KEY') ??
      '';
    const secretKey =
      this.config.get<string>('AWS_SECRET_ACCESS_KEY') ??
      this.config.get<string>('MINIO_SECRET_KEY') ??
      '';
    this.bucket =
      this.config.get<string>('S3_BUCKET') ??
      this.config.get<string>('MINIO_BUCKET') ??
      'rwptms-screenshots';
    this.signingKey =
      this.config.get<string>('SCREENSHOT_SIGNING_KEY') ??
      (secretKey || 'default-signing-key-change-me');
    this.baseUrl =
      this.config.get<string>('GATEWAY_URL') ?? 'http://localhost:3000';

    const s3Config: ConstructorParameters<typeof S3Client>[0] = {
      region,
      credentials:
        accessKey && secretKey
          ? { accessKeyId: accessKey, secretAccessKey: secretKey }
          : undefined,
    };
    if (endpoint) {
      s3Config.endpoint = `http://${endpoint}:${port}`;
      s3Config.forcePathStyle = true;
    }
    this.s3 = new S3Client(s3Config);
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

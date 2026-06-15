import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import type { Readable } from 'stream';
import { randomUUID } from 'crypto';
import { resolveS3Config } from '@rwptms/shared';

const UPLOAD_PREFIX = 'uploads/notion-images/';

@Injectable()
export class NotionImageStorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private bucketChecked = false;
  private readonly logger = new Logger(NotionImageStorageService.name);

  constructor(private config: ConfigService) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  static keyPrefix(): string {
    return UPLOAD_PREFIX;
  }

  private async ensureBucket(): Promise<void> {
    if (this.bucketChecked) return;
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    this.bucketChecked = true;
  }

  async upload(
    orgId: string,
    pageId: string,
    buffer: Buffer,
    originalName: string,
    contentType?: string,
  ): Promise<{ url: string; key: string }> {
    await this.ensureBucket();
    const ext = originalName.includes('.')
      ? originalName.slice(originalName.lastIndexOf('.'))
      : '';
    const key = `${UPLOAD_PREFIX}${orgId}/${pageId}/${randomUUID()}${ext}`;
    const input: PutObjectCommandInput = {
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType ?? 'application/octet-stream',
    };
    await this.s3.send(new PutObjectCommand(input));
    const gatewayUrl =
      this.config.get<string>('GATEWAY_URL') ?? 'http://localhost:3000';
    const url = `${gatewayUrl}/v1/notion/assets/${key}`;
    this.logger.debug(`Uploaded notion image ${key}`);
    return { url, key };
  }

  async getStream(key: string): Promise<Readable | null> {
    try {
      const out = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return (out.Body as Readable) ?? null;
    } catch {
      return null;
    }
  }
}

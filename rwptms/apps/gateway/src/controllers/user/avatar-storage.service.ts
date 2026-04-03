import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import type { Readable } from 'stream';
import { resolveS3Config } from '@rwptms/shared';

const AVATAR_PREFIX = 'avatars/';

@Injectable()
export class AvatarStorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private bucketChecked = false;
  private readonly logger = new Logger(AvatarStorageService.name);

  constructor(private config: ConfigService) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    if (resolvedS3.endpoint) {
      this.logger.log(
        `Avatar storage endpoint: ${resolvedS3.endpoint} bucket=${this.bucket}`,
      );
    }
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  /** Storage key prefix for avatars (MinIO path). */
  static keyPrefix(): string {
    return AVATAR_PREFIX;
  }

  /** True if avatarUrl is a MinIO path we store (avatars/...). */
  static isAvatarPath(storagePath: string | null | undefined): boolean {
    return (
      typeof storagePath === 'string' && storagePath.startsWith(AVATAR_PREFIX)
    );
  }

  /** Build storage key: avatars/{orgId}/{userId}/avatar.webp (fixed per user, overwrites on upload). */
  buildKey(orgId: string, userId: string): string {
    return `${AVATAR_PREFIX}${orgId}/${userId}/avatar.webp`;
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

  async upload(buffer: Buffer, key: string): Promise<void> {
    await this.ensureBucket();
    const input: PutObjectCommandInput = {
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
    };
    try {
      await this.s3.send(new PutObjectCommand(input));
      this.logger.debug(`Avatar uploaded: ${key} (${buffer.length} bytes)`);
    } catch (err) {
      this.logger.error(
        `Avatar upload failed: key=${key} bucket=${this.bucket} error=${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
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

  async delete(key: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}

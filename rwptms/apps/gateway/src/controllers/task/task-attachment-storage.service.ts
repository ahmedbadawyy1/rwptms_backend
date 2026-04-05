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

const UPLOAD_PREFIX = 'uploads/task-attachments/';
/** Chat message files (images, PDF, Office, etc.) — same bucket as task attachments. */
export const CHAT_ATTACHMENT_PREFIX = 'uploads/chat-attachments/';

@Injectable()
export class TaskAttachmentStorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private bucketChecked = false;
  private readonly logger = new Logger(TaskAttachmentStorageService.name);

  constructor(private config: ConfigService) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    if (resolvedS3.endpoint) {
      this.logger.log(
        `Attachment storage endpoint: ${resolvedS3.endpoint} bucket=${this.bucket}`,
      );
    }
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  /** Storage path used in DB: uploads/task-attachments/{taskId}/{filename} */
  static keyPrefix(): string {
    return UPLOAD_PREFIX;
  }

  /** True if this storagePath is stored in MinIO (new uploads). */
  static isMinioPath(storagePath: string): boolean {
    return storagePath.startsWith(UPLOAD_PREFIX);
  }

  /** Chat attachments uploaded via POST /v1/channels/:id/messages/upload */
  static isChatAttachmentPath(storagePath: string): boolean {
    return storagePath.startsWith(CHAT_ATTACHMENT_PREFIX);
  }

  /** Stream from S3/MinIO (task or chat prefix). */
  static isObjectStoragePath(storagePath: string): boolean {
    return (
      TaskAttachmentStorageService.isMinioPath(storagePath) ||
      TaskAttachmentStorageService.isChatAttachmentPath(storagePath)
    );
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
    buffer: Buffer,
    key: string,
    contentType?: string,
  ): Promise<void> {
    await this.ensureBucket();
    const input: PutObjectCommandInput = {
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType ?? 'application/octet-stream',
    };
    try {
      await this.s3.send(new PutObjectCommand(input));
      this.logger.debug(
        `Uploaded ${key} (${buffer.length} bytes) to ${this.bucket}`,
      );
    } catch (err) {
      this.logger.error(
        `MinIO upload failed: key=${key} bucket=${this.bucket} error=${err instanceof Error ? err.message : String(err)}`,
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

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

const UPLOAD_PREFIX = 'uploads/task-attachments/';

@Injectable()
export class TaskAttachmentStorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private bucketChecked = false;
  private readonly logger = new Logger(TaskAttachmentStorageService.name);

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
      this.logger.log(`MinIO/S3: ${s3Config.endpoint} bucket=${this.bucket}`);
    } else {
      this.logger.warn(
        'MINIO_ENDPOINT not set - using default S3 endpoint (files may go to AWS, not MinIO)',
      );
    }
    this.s3 = new S3Client(s3Config);
  }

  /** Storage path used in DB: uploads/task-attachments/{taskId}/{filename} */
  static keyPrefix(): string {
    return UPLOAD_PREFIX;
  }

  /** True if this storagePath is stored in MinIO (new uploads). */
  static isMinioPath(storagePath: string): boolean {
    return storagePath.startsWith(UPLOAD_PREFIX);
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

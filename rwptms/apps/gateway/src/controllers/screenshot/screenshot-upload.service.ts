import { BadRequestException, Injectable, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';
import {
  PutObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  S3Client,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import type { Readable } from 'stream';
import { DateTime } from 'luxon';
import { NATS_PATTERNS } from '@rwptms/shared';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];
const JPEG_SIG = [0xff, 0xd8, 0xff];

@Injectable()
export class ScreenshotUploadService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private bucketChecked = false;

  constructor(
    private config: ConfigService,
    @Inject('TIME_SERVICE') private timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private agentClient: ClientProxy,
    @Inject('SCREENSHOT_SERVICE') private screenshotClient: ClientProxy,
  ) {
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
    }
    this.s3 = new S3Client(s3Config);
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

  private validateMagicBytes(buffer: Buffer): void {
    if (!buffer || buffer.length < 4)
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG.',
      });
    const ok =
      (buffer[0] === PNG_SIG[0] &&
        buffer[1] === PNG_SIG[1] &&
        buffer[2] === PNG_SIG[2] &&
        buffer[3] === PNG_SIG[3]) ||
      (buffer[0] === JPEG_SIG[0] &&
        buffer[1] === JPEG_SIG[1] &&
        buffer[2] === JPEG_SIG[2]);
    if (!ok)
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG.',
      });
  }

  private async uploadToS3(buffer: Buffer, path: string): Promise<void> {
    const input: PutObjectCommandInput = {
      Bucket: this.bucket,
      Key: path,
      Body: buffer,
      ContentType: 'image/webp',
    };
    await this.s3.send(new PutObjectCommand(input));
  }

  async getObject(
    path: string,
  ): Promise<{ body: Readable | null; contentType?: string }> {
    try {
      const out = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: path }),
      );
      return {
        body: (out.Body as Readable) ?? null,
        contentType: out.ContentType,
      };
    } catch {
      return { body: null };
    }
  }

  async upload(
    buffer: Buffer,
    userId: string,
    orgId: string,
    options?: { capturedAt?: string; windowTitle?: string; checksum?: string },
  ): Promise<Record<string, unknown>> {
    // 1. Validate session
    const session = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, { userId, orgId })
        .pipe(
          timeout(5000),
          catchError(() => of(null)),
        ),
    );
    if (!session?.active) {
      throw new BadRequestException({
        code: 'SESSION_NOT_ACTIVE',
        message: 'No active work session. Check in first.',
      });
    }

    // 2. Check policy
    const config = (await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.GET_CONFIG, { userId, orgId })
        .pipe(
          timeout(5000),
          catchError(() => of({})),
        ),
    )) as Record<string, unknown>;
    const screenshotsEnabled = config?.screenshotsEnabled ?? true;
    if (!screenshotsEnabled) {
      throw new BadRequestException({
        code: 'SCREENSHOTS_DISABLED',
        message: 'Screenshots are disabled for this organization.',
      });
    }

    // 3. Validate magic bytes
    this.validateMagicBytes(buffer);

    // 4. Checksum
    const computedChecksum = createHash('sha256').update(buffer).digest('hex');
    const clientChecksum = options?.checksum;
    if (clientChecksum && clientChecksum !== computedChecksum) {
      throw new BadRequestException({
        code: 'INVALID_CHECKSUM',
        message: 'Checksum mismatch.',
      });
    }

    const capturedAt = options?.capturedAt
      ? new Date(options.capturedAt)
      : new Date();
    const dateStr =
      DateTime.fromJSDate(capturedAt).toISODate() ??
      DateTime.now().toISODate() ??
      'unknown';
    const fileId = uuidv4();
    const fullPath = `screenshots/${orgId}/${userId}/${dateStr}/${fileId}.webp`;
    const thumbPath = `screenshots/${orgId}/${userId}/${dateStr}/${fileId}-thumb.webp`;

    // 5. Ensure bucket exists (auto-create for MinIO)
    await this.ensureBucket();

    // 6. Compress WebP, thumbnail
    const webpBuffer = await sharp(buffer).webp({ quality: 75 }).toBuffer();
    const thumbBuffer = await sharp(buffer)
      .resize(320, 180, { fit: 'cover' })
      .webp({ quality: 50 })
      .toBuffer();

    // 7. Upload to S3
    await this.uploadToS3(webpBuffer, fullPath);
    await this.uploadToS3(thumbBuffer, thumbPath);

    const retentionDays = (config?.screenshotRetentionDays as number) ?? 30;

    // 8. Send metadata only to screenshot-svc (avoids NATS MAX_PAYLOAD_EXCEEDED)
    const data = await firstValueFrom(
      this.screenshotClient
        .send(NATS_PATTERNS.SCREENSHOT.UPLOAD_METADATA, {
          userId,
          orgId,
          workSessionId: session.sessionId ?? null,
          storagePath: fullPath,
          thumbnailPath: thumbPath,
          fileSize: webpBuffer.length,
          checksum: computedChecksum,
          capturedAt: capturedAt.toISOString(),
          retentionDays,
        })
        .pipe(
          timeout(10000),
          catchError((err: { error?: { code?: string; message?: string } }) => {
            const code = err?.error?.code ?? 'INTERNAL_ERROR';
            const message = err?.error?.message ?? String(err);
            throw new BadRequestException({ code, message });
          }),
        ),
    );

    return data as Record<string, unknown>;
  }
}

import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { DateTime } from 'luxon';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Screenshot } from './entities/screenshot.entity';
import { ImageService } from './services/image.service';
import { StorageService } from './services/storage.service';

type UploadPayload = {
  userId: string;
  orgId: string;
  workSessionId?: string | null;
  file?: { buffer?: Buffer | string | { type: string; data: number[] }; originalname?: string; mimetype?: string };
  capturedAt?: string;
  windowTitle?: string;
  checksum?: string;
};

type GetPayload = { userId: string; orgId: string; id: string; role?: string };

type ListPayload = {
  userId: string;
  orgId: string;
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
};

type DeletePayload = { userId: string; orgId: string; id: string };

type UploadMetadataPayload = {
  userId: string;
  orgId: string;
  workSessionId?: string | null;
  storagePath: string;
  thumbnailPath: string;
  fileSize: number;
  checksum: string;
  capturedAt: string;
  retentionDays?: number;
};

function toBuffer(data: UploadPayload['file']): Buffer | null {
  if (!data?.buffer) return null;
  const b = data.buffer;
  if (Buffer.isBuffer(b)) return b;
  if (typeof b === 'string') return Buffer.from(b, 'base64');
  if (typeof b === 'object' && Array.isArray((b as { data?: number[] }).data)) return Buffer.from((b as { data: number[] }).data);
  return null;
}

@Controller()
export class ScreenshotSvcController {
  private readonly logger = new Logger(ScreenshotSvcController.name);

  constructor(
    @InjectRepository(Screenshot) private readonly screenshotRepo: Repository<Screenshot>,
    private readonly imageService: ImageService,
    private readonly storageService: StorageService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.UPLOAD)
  async upload(@Payload() payload: UploadPayload) {
    // 1. Validate session
    const session = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.VALIDATE_SESSION, { userId: payload.userId, orgId: payload.orgId }).pipe(
        timeout(5000),
        catchError(() => of(null)),
      ),
    );
    if (!session?.active) {
      throw new RpcException({ code: 'SESSION_NOT_ACTIVE', message: 'No active work session. Check in first.' });
    }

    // 2. Check policy
    const config = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_CONFIG, { userId: payload.userId, orgId: payload.orgId }).pipe(
        timeout(5000),
        catchError(() => of({})),
      ),
    );
    const screenshotsEnabled = (config as Record<string, unknown>)?.screenshotsEnabled ?? true;
    if (!screenshotsEnabled) {
      throw new RpcException({ code: 'SCREENSHOTS_DISABLED', message: 'Screenshots are disabled for this organization.' });
    }
    const intervalMinutes = ((config as Record<string, unknown>)?.screenshotIntervalMinutes as number) ?? 5;

    // 3. Check interval
    const last = await this.screenshotRepo.findOne({
      where: { userId: payload.userId, organizationId: payload.orgId },
      order: { capturedAt: 'DESC' },
    });
    if (last?.capturedAt) {
      const nextAllowed = DateTime.fromJSDate(new Date(last.capturedAt)).plus({ minutes: intervalMinutes });
      if (DateTime.now() < nextAllowed) {
        throw new RpcException({
          code: 'SCREENSHOT_INTERVAL',
          message: `Wait ${intervalMinutes} minutes between screenshots. Next allowed at ${nextAllowed.toISO()}.`,
        });
      }
    }

    const buffer = toBuffer(payload.file);
    if (!buffer || buffer.length === 0) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'No file buffer provided.' });
    }

    // 4. Validate magic bytes
    try {
      this.imageService.validateMagicBytes(buffer);
    } catch {
      throw new RpcException({ code: 'INVALID_FILE_TYPE', message: 'File must be PNG or JPEG.' });
    }

    // 5. Checksum
    const computedChecksum = createHash('sha256').update(buffer).digest('hex');
    const clientChecksum = payload.checksum;
    if (clientChecksum && clientChecksum !== computedChecksum) {
      throw new RpcException({ code: 'INVALID_CHECKSUM', message: 'File checksum mismatch.' });
    }

    const capturedAt = payload.capturedAt ? new Date(payload.capturedAt) : new Date();
    const dateStr = DateTime.fromJSDate(capturedAt).toISODate() ?? DateTime.now().toISODate() ?? 'unknown';
    const fileId = uuidv4();
    const fullPath = `screenshots/${payload.orgId}/${payload.userId}/${dateStr}/${fileId}.webp`;
    const thumbPath = `screenshots/${payload.orgId}/${payload.userId}/${dateStr}/${fileId}-thumb.webp`;

    // 6. Compress to WebP
    const webpBuffer = await this.imageService.compressToWebP(buffer, 75);
    // 7. Thumbnail
    const thumbBuffer = await this.imageService.generateThumbnail(buffer, 50);

    // 8. Upload to S3
    try {
      await this.storageService.uploadToS3(webpBuffer, fullPath);
      await this.storageService.uploadToS3(thumbBuffer, thumbPath);
    } catch (err) {
      this.logger.error(`S3 upload failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Failed to upload to storage. Check S3/MinIO configuration.',
      });
    }

    const retentionDays = ((config as Record<string, unknown>)?.screenshotRetentionDays as number) ?? 30;
    const expiresAt = DateTime.fromJSDate(capturedAt).plus({ days: retentionDays }).toJSDate();
    const uploadedAt = new Date();

    // 9. Insert record
    const screenshot = await this.screenshotRepo.save(
      this.screenshotRepo.create({
        userId: payload.userId,
        workSessionId: payload.workSessionId ?? (session.sessionId as string) ?? null,
        organizationId: payload.orgId,
        status: 'uploaded',
        storagePath: fullPath,
        fileSize: String(webpBuffer.length),
        thumbnailPath: thumbPath,
        checksum: computedChecksum,
        capturedAt,
        uploadedAt,
        retentionDays,
        expiresAt,
      }),
    );

    this.emit('screenshot.uploaded', { screenshotId: screenshot.id, userId: payload.userId, orgId: payload.orgId });
    return screenshot;
  }

  /** Metadata-only upload: gateway does file processing + S3, sends metadata to avoid NATS payload limit */
  @MessagePattern(NATS_PATTERNS.SCREENSHOT.UPLOAD_METADATA)
  async uploadMetadata(@Payload() payload: UploadMetadataPayload) {
    // 1. Validate session
    const session = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.VALIDATE_SESSION, { userId: payload.userId, orgId: payload.orgId }).pipe(
        timeout(5000),
        catchError(() => of(null)),
      ),
    );
    if (!session?.active) {
      throw new RpcException({ code: 'SESSION_NOT_ACTIVE', message: 'No active work session. Check in first.' });
    }

    // 2. Check policy
    const config = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_CONFIG, { userId: payload.userId, orgId: payload.orgId }).pipe(
        timeout(5000),
        catchError(() => of({})),
      ),
    );
    const screenshotsEnabled = (config as Record<string, unknown>)?.screenshotsEnabled ?? true;
    if (!screenshotsEnabled) {
      throw new RpcException({ code: 'SCREENSHOTS_DISABLED', message: 'Screenshots are disabled for this organization.' });
    }
    const intervalMinutes = ((config as Record<string, unknown>)?.screenshotIntervalMinutes as number) ?? 5;

    // 3. Check interval
    const last = await this.screenshotRepo.findOne({
      where: { userId: payload.userId, organizationId: payload.orgId },
      order: { capturedAt: 'DESC' },
    });
    if (last?.capturedAt) {
      const nextAllowed = DateTime.fromJSDate(new Date(last.capturedAt)).plus({ minutes: intervalMinutes });
      if (DateTime.now() < nextAllowed) {
        throw new RpcException({
          code: 'SCREENSHOT_INTERVAL',
          message: `Wait ${intervalMinutes} minutes between screenshots.`,
        });
      }
    }

    const capturedAt = new Date(payload.capturedAt);
    const retentionDays = payload.retentionDays ?? ((config as Record<string, unknown>)?.screenshotRetentionDays as number) ?? 30;
    const expiresAt = DateTime.fromJSDate(capturedAt).plus({ days: retentionDays }).toJSDate();
    const uploadedAt = new Date();

    const screenshot = await this.screenshotRepo.save(
      this.screenshotRepo.create({
        userId: payload.userId,
        workSessionId: payload.workSessionId ?? (session.sessionId as string) ?? null,
        organizationId: payload.orgId,
        status: 'uploaded',
        storagePath: payload.storagePath,
        fileSize: String(payload.fileSize),
        thumbnailPath: payload.thumbnailPath,
        checksum: payload.checksum,
        capturedAt,
        uploadedAt,
        retentionDays,
        expiresAt,
      }),
    );

    this.emit('screenshot.uploaded', { screenshotId: screenshot.id, userId: payload.userId, orgId: payload.orgId });
    return screenshot;
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.GET)
  async get(@Payload() payload: GetPayload) {
    const screenshot = await this.screenshotRepo.findOne({ where: { id: payload.id } });
    if (!screenshot) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Screenshot not found.' });
    }
    if (screenshot.organizationId !== payload.orgId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const isOwner = screenshot.userId === payload.userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes((payload.role ?? '').toLowerCase());
    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const signedUrl = screenshot.storagePath
      ? this.storageService.generateSignedUrl(screenshot.storagePath, payload.userId, 300)
      : null;
    return { ...screenshot, signedUrl };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.LIST)
  async list(@Payload() payload: ListPayload) {
    const qb = this.screenshotRepo
      .createQueryBuilder('s')
      .where('s.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('s.status != :status', { status: 'deleted' });
    if (payload.userId) qb.andWhere('s.user_id = :userId', { userId: payload.userId });
    if (payload.startDate) qb.andWhere('s.captured_at >= :start', { start: payload.startDate });
    if (payload.endDate) qb.andWhere('s.captured_at <= :end', { end: payload.endDate });
    qb.orderBy('s.captured_at', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.THUMBNAIL)
  async thumbnail(@Payload() payload: GetPayload) {
    const screenshot = await this.screenshotRepo.findOne({ where: { id: payload.id } });
    if (!screenshot) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Screenshot not found.' });
    }
    if (screenshot.organizationId !== payload.orgId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const isOwner = screenshot.userId === payload.userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes((payload.role ?? '').toLowerCase());
    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const signedUrl = screenshot.thumbnailPath
      ? this.storageService.generateSignedUrl(screenshot.thumbnailPath, payload.userId, 300)
      : null;
    return { signedUrl, thumbnailPath: screenshot.thumbnailPath };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.DELETE)
  async delete(@Payload() payload: DeletePayload) {
    const screenshot = await this.screenshotRepo.findOne({ where: { id: payload.id } });
    if (!screenshot) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Screenshot not found.' });
    }
    if (screenshot.organizationId !== payload.orgId || screenshot.userId !== payload.userId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    try {
      if (screenshot.storagePath) await this.storageService.deleteFromS3(screenshot.storagePath);
      if (screenshot.thumbnailPath) await this.storageService.deleteFromS3(screenshot.thumbnailPath);
    } catch (err) {
      this.logger.warn(`S3 delete failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.screenshotRepo.update(payload.id, { status: 'deleted', storagePath: null, thumbnailPath: null });
    return { deleted: true };
  }

  @Cron('0 2 * * *')
  async enforceRetentionPolicy(): Promise<void> {
    const expired = await this.screenshotRepo.find({
      where: { expiresAt: LessThan(new Date()), status: 'uploaded' as const },
      take: 500,
    });
    for (const s of expired) {
      try {
        if (s.storagePath) await this.storageService.deleteFromS3(s.storagePath);
        if (s.thumbnailPath) await this.storageService.deleteFromS3(s.thumbnailPath);
      } catch (err) {
        this.logger.warn(`Retention delete failed for ${s.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      await this.screenshotRepo.update(s.id, { status: 'deleted', storagePath: null, thumbnailPath: null });
    }
    if (expired.length > 0) this.logger.log(`Retention: deleted ${expired.length} expired screenshots`);
  }
}

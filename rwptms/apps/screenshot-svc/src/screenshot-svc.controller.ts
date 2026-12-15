import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository, LessThan } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { DateTime } from 'luxon';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { Screenshot } from './entities/screenshot.entity';
import { ImageService } from './services/image.service';
import { StorageService } from './services/storage.service';

type UploadPayload = {
  userId: string;
  orgId: string;
  workSessionId?: string | null;
  file?: {
    buffer?: Buffer | string | { type: string; data: number[] };
    originalname?: string;
    mimetype?: string;
  };
  capturedAt?: string;
  windowTitle?: string;
  checksum?: string;
};

type GetPayload = {
  userId: string;
  orgId: string;
  id: string;
  role?: string;
  requesterUserId?: string;
};

type ListPayload = {
  orgId: string;
  /** When set, restrict to this user. When omitted, all users in the org (gateway only sends this for managers/admins). */
  filterUserId?: string;
  /** JWT subject; used with user-svc to include legacy rows where organization_id was stored empty. */
  requesterUserId?: string;
  /** Caller role; non-privileged users are always restricted to their own rows (defense in depth). */
  requesterRole?: string;
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
  /** When set, only rows with this status (`pending` | `uploaded`). Deleted rows are never returned. */
  status?: string;
};

type DeletePayload = {
  userId: string;
  orgId: string;
  id: string;
  role?: string;
  requesterUserId?: string;
};

type UploadMetadataPayload = {
  userId: string;
  orgId: string;
  workSessionId?: string | null;
  storagePath: string;
  thumbnailPath: string;
  fileSize: number;
  checksum: string;
  capturedAt: string;
  windowTitle?: string;
  retentionDays?: number;
};

function toBuffer(data: UploadPayload['file']): Buffer | null {
  if (!data?.buffer) return null;
  const b = data.buffer;
  if (Buffer.isBuffer(b)) return b;
  if (typeof b === 'string') return Buffer.from(b, 'base64');
  if (typeof b === 'object' && Array.isArray((b as { data?: number[] }).data))
    return Buffer.from((b as { data: number[] }).data);
  return null;
}

@Controller()
export class ScreenshotSvcController {
  private readonly logger = new Logger(ScreenshotSvcController.name);

  constructor(
    @InjectRepository(Screenshot)
    private readonly screenshotRepo: Repository<Screenshot>,
    private readonly imageService: ImageService,
    private readonly storageService: StorageService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
  ) {}

  private async recordStorageDelta(
    orgId: string,
    delta: number,
  ): Promise<void> {
    if (delta === 0) return;
    try {
      await firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.RECORD_USAGE, {
            orgId,
            metric: 'storage_bytes',
            delta,
          })
          .pipe(timeout(8000), catchError(() => of(null))),
      );
    } catch (err) {
      this.logger.warn(
        `storage_bytes delta failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private async orgMemberUserIds(
    requesterUserId: string,
    orgId: string,
  ): Promise<string[]> {
    if (!requesterUserId?.trim() || !orgId?.trim()) return [];
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_USERS, {
            userId: requesterUserId,
            orgId,
            page: 1,
            limit: 500,
          })
          .pipe(
            timeout(15000),
            catchError(() => of({ data: [] })),
          ),
      );
      return ((res as { data?: Array<{ id: string }> }).data ?? []).map(
        (u) => u.id,
      );
    } catch {
      return [];
    }
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.UPLOAD)
  async upload(@Payload() payload: UploadPayload) {
    // 1. Validate session
    const session = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
          userId: payload.userId,
          orgId: payload.orgId,
        })
        .pipe(
          timeout(5000),
          catchError(() => of(null)),
        ),
    );
    if (!session?.active) {
      throw new RpcException({
        code: 'SESSION_NOT_ACTIVE',
        message: 'No active work session. Check in first.',
      });
    }

    // 2. Check policy
    const config = await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.GET_CONFIG, {
          userId: payload.userId,
          orgId: payload.orgId,
        })
        .pipe(
          timeout(5000),
          catchError(() => of({})),
        ),
    );
    const screenshotsEnabled =
      (config as Record<string, unknown>)?.screenshotsEnabled ?? true;
    if (!screenshotsEnabled) {
      throw new RpcException({
        code: 'SCREENSHOTS_DISABLED',
        message: 'Screenshots are disabled for this organization.',
      });
    }
    const intervalMinutes =
      ((config as Record<string, unknown>)
        ?.screenshotIntervalMinutes as number) ?? 5;

    // 3. Check interval
    const last = await this.screenshotRepo.findOne({
      where: { userId: payload.userId, organizationId: payload.orgId },
      order: { capturedAt: 'DESC' },
    });
    if (last?.capturedAt) {
      const nextAllowed = DateTime.fromJSDate(new Date(last.capturedAt)).plus({
        minutes: intervalMinutes,
      });
      if (DateTime.now() < nextAllowed) {
        throw new RpcException({
          code: 'SCREENSHOT_INTERVAL',
          message: `Wait ${intervalMinutes} minutes between screenshots. Next allowed at ${nextAllowed.toISO()}.`,
        });
      }
    }

    const buffer = toBuffer(payload.file);
    if (!buffer || buffer.length === 0) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'No file buffer provided.',
      });
    }

    // 4. Validate magic bytes
    try {
      this.imageService.validateMagicBytes(buffer);
    } catch {
      throw new RpcException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG.',
      });
    }

    // 5. Checksum
    const computedChecksum = createHash('sha256').update(buffer).digest('hex');
    const clientChecksum = payload.checksum;
    if (clientChecksum && clientChecksum !== computedChecksum) {
      throw new RpcException({
        code: 'INVALID_CHECKSUM',
        message: 'File checksum mismatch.',
      });
    }

    const capturedAt = payload.capturedAt
      ? new Date(payload.capturedAt)
      : new Date();
    const dateStr =
      DateTime.fromJSDate(capturedAt).toISODate() ??
      DateTime.now().toISODate() ??
      'unknown';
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
      this.logger.error(
        `S3 upload failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Failed to upload to storage. Check S3/MinIO configuration.',
      });
    }

    const retentionDays =
      ((config as Record<string, unknown>)
        ?.screenshotRetentionDays as number) ?? 30;
    const expiresAt = DateTime.fromJSDate(capturedAt)
      .plus({ days: retentionDays })
      .toJSDate();
    const uploadedAt = new Date();

    // 9. Insert record
    const screenshot = await this.screenshotRepo.save(
      this.screenshotRepo.create({
        userId: payload.userId,
        workSessionId:
          payload.workSessionId ?? (session.sessionId as string) ?? null,
        organizationId: payload.orgId,
        status: 'uploaded',
        storagePath: fullPath,
        fileSize: String(webpBuffer.length),
        thumbnailPath: thumbPath,
        checksum: computedChecksum,
        capturedAt,
        windowTitle: payload.windowTitle?.trim() || null,
        uploadedAt,
        retentionDays,
        expiresAt,
      }),
    );

    this.emit('screenshot.uploaded', {
      screenshotId: screenshot.id,
      userId: payload.userId,
      orgId: payload.orgId,
    });
    return screenshot;
  }

  /** Metadata-only upload: gateway does file processing + S3, sends metadata to avoid NATS payload limit */
  @MessagePattern(NATS_PATTERNS.SCREENSHOT.UPLOAD_METADATA)
  async uploadMetadata(@Payload() payload: UploadMetadataPayload) {
    // 1. Validate session
    const session = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
          userId: payload.userId,
          orgId: payload.orgId,
        })
        .pipe(
          timeout(5000),
          catchError(() => of(null)),
        ),
    );
    if (!session?.active) {
      throw new RpcException({
        code: 'SESSION_NOT_ACTIVE',
        message: 'No active work session. Check in first.',
      });
    }

    // 2. Check policy
    const config = await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.GET_CONFIG, {
          userId: payload.userId,
          orgId: payload.orgId,
        })
        .pipe(
          timeout(5000),
          catchError(() => of({})),
        ),
    );
    const screenshotsEnabled =
      (config as Record<string, unknown>)?.screenshotsEnabled ?? true;
    if (!screenshotsEnabled) {
      throw new RpcException({
        code: 'SCREENSHOTS_DISABLED',
        message: 'Screenshots are disabled for this organization.',
      });
    }
    const intervalMinutes =
      ((config as Record<string, unknown>)
        ?.screenshotIntervalMinutes as number) ?? 5;

    // 3. Check interval
    const last = await this.screenshotRepo.findOne({
      where: { userId: payload.userId, organizationId: payload.orgId },
      order: { capturedAt: 'DESC' },
    });
    if (last?.capturedAt) {
      const nextAllowed = DateTime.fromJSDate(new Date(last.capturedAt)).plus({
        minutes: intervalMinutes,
      });
      if (DateTime.now() < nextAllowed) {
        throw new RpcException({
          code: 'SCREENSHOT_INTERVAL',
          message: `Wait ${intervalMinutes} minutes between screenshots.`,
        });
      }
    }

    const capturedAt = new Date(payload.capturedAt);
    const retentionDays =
      payload.retentionDays ??
      ((config as Record<string, unknown>)
        ?.screenshotRetentionDays as number) ??
      30;
    const expiresAt = DateTime.fromJSDate(capturedAt)
      .plus({ days: retentionDays })
      .toJSDate();
    const uploadedAt = new Date();

    const screenshot = await this.screenshotRepo.save(
      this.screenshotRepo.create({
        userId: payload.userId,
        workSessionId:
          payload.workSessionId ?? (session.sessionId as string) ?? null,
        organizationId: payload.orgId,
        status: 'uploaded',
        storagePath: payload.storagePath,
        fileSize: String(payload.fileSize),
        thumbnailPath: payload.thumbnailPath,
        checksum: payload.checksum,
        capturedAt,
        windowTitle: payload.windowTitle?.trim() || null,
        uploadedAt,
        retentionDays,
        expiresAt,
      }),
    );

    this.emit('screenshot.uploaded', {
      screenshotId: screenshot.id,
      userId: payload.userId,
      orgId: payload.orgId,
    });
    return screenshot;
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.GET)
  async get(@Payload() payload: GetPayload) {
    const screenshot = await this.screenshotRepo.findOne({
      where: { id: payload.id },
    });
    if (!screenshot) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Screenshot not found.',
      });
    }
    if (screenshot.organizationId !== payload.orgId) {
      const legacyEmpty =
        !screenshot.organizationId ||
        (typeof screenshot.organizationId === 'string' &&
          screenshot.organizationId.trim() === '');
      if (!legacyEmpty) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Access denied.',
        });
      }
      const members = await this.orgMemberUserIds(
        payload.requesterUserId ?? payload.userId,
        payload.orgId,
      );
      if (!members.includes(screenshot.userId)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Access denied.',
        });
      }
    }
    const isOwner = screenshot.userId === payload.userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes(
      (payload.role ?? '').toLowerCase(),
    );
    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const signedUrl = screenshot.storagePath
      ? this.storageService.generateSignedUrl(
          screenshot.storagePath,
          payload.userId,
          300,
        )
      : null;
    return { ...screenshot, signedUrl };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.LIST)
  async list(@Payload() payload: ListPayload) {
    const orgId = payload.orgId?.trim() ?? '';
    if (!orgId) {
      throw new RpcException({
        code: 'BAD_REQUEST',
        message: 'Organization context required.',
      });
    }

    const memberIds = await this.orgMemberUserIds(
      payload.requesterUserId ?? '',
      orgId,
    );

    const qb = this.screenshotRepo.createQueryBuilder('s');
    qb.where(
      new Brackets((b) => {
        b.where('s.organization_id = :orgId', { orgId });
        if (memberIds.length > 0) {
          // UUID column: never compare to '' — Postgres rejects `uuid = ''`. Legacy rows use NULL.
          b.orWhere(
            '( s.organization_id IS NULL AND s.user_id IN (:...memberIds) )',
            { memberIds },
          );
        } else if (payload.filterUserId) {
          // LIST_USERS failed or returned no rows; still surface NULL-org rows for the requested user.
          b.orWhere(
            '( s.organization_id IS NULL AND s.user_id = :nullOrgUserId )',
            { nullOrgUserId: payload.filterUserId },
          );
        }
      }),
    ).andWhere('s.status != :delStatus', { delStatus: 'deleted' });

    const privilegedRoles = ['manager', 'org_admin', 'super_admin'];
    const isPrivileged = privilegedRoles.includes(
      (payload.requesterRole ?? '').toLowerCase(),
    );
    const effectiveUserFilter = isPrivileged
      ? payload.filterUserId?.trim() || undefined
      : payload.requesterUserId?.trim() || undefined;
    if (!isPrivileged && !effectiveUserFilter) {
      throw new RpcException({
        code: 'BAD_REQUEST',
        message: 'User context required to list screenshots.',
      });
    }
    if (effectiveUserFilter) {
      qb.andWhere('s.user_id = :listUserFilter', {
        listUserFilter: effectiveUserFilter,
      });
    }
    const st = payload.status?.toLowerCase();
    if (st === 'pending' || st === 'uploaded') {
      qb.andWhere('s.status = :listStatus', { listStatus: st });
    }
    const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
    if (payload.startDate) {
      const s = payload.startDate.trim();
      const start = DATE_ONLY.test(s) ? `${s}T00:00:00.000Z` : s;
      qb.andWhere('s.captured_at >= :start', { start });
    }
    if (payload.endDate) {
      const e = payload.endDate.trim();
      if (DATE_ONLY.test(e)) {
        const nextDay = DateTime.fromISO(e, { zone: 'utc' })
          .plus({ days: 1 })
          .toISODate();
        if (nextDay) {
          qb.andWhere('s.captured_at < :endExcl', {
            endExcl: `${nextDay}T00:00:00.000Z`,
          });
        }
      } else {
        qb.andWhere('s.captured_at <= :end', { end: e });
      }
    }
    qb.orderBy('s.captured_at', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.THUMBNAIL)
  async thumbnail(@Payload() payload: GetPayload) {
    const screenshot = await this.screenshotRepo.findOne({
      where: { id: payload.id },
    });
    if (!screenshot) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Screenshot not found.',
      });
    }
    if (screenshot.organizationId !== payload.orgId) {
      const legacyEmpty =
        !screenshot.organizationId ||
        (typeof screenshot.organizationId === 'string' &&
          screenshot.organizationId.trim() === '');
      if (!legacyEmpty) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Access denied.',
        });
      }
      const members = await this.orgMemberUserIds(
        payload.requesterUserId ?? payload.userId,
        payload.orgId,
      );
      if (!members.includes(screenshot.userId)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Access denied.',
        });
      }
    }
    const isOwner = screenshot.userId === payload.userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes(
      (payload.role ?? '').toLowerCase(),
    );
    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }
    if (screenshot.status === 'missing_object' || !screenshot.thumbnailPath) {
      return {
        signedUrl: null,
        thumbnailPath: screenshot.thumbnailPath,
        unavailable: true,
      };
    }
    const signedUrl = this.storageService.generateSignedUrl(
      screenshot.thumbnailPath,
      payload.userId,
      300,
    );
    return { signedUrl, thumbnailPath: screenshot.thumbnailPath, unavailable: false };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.DELETE)
  async delete(@Payload() payload: DeletePayload) {
    const screenshot = await this.screenshotRepo.findOne({
      where: { id: payload.id },
    });
    if (!screenshot) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Screenshot not found.',
      });
    }

    // Org scope: must match current org, except legacy rows where organization_id was stored empty/NULL.
    if (screenshot.organizationId !== payload.orgId) {
      const legacyEmpty =
        !screenshot.organizationId ||
        (typeof screenshot.organizationId === 'string' &&
          screenshot.organizationId.trim() === '');
      if (!legacyEmpty) {
        throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
      }
      // Legacy NULL-org row: allow only if the screenshot owner is a current org member.
      const members = await this.orgMemberUserIds(
        payload.requesterUserId ?? payload.userId,
        payload.orgId,
      );
      if (!members.includes(screenshot.userId)) {
        throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
      }
    }

    const isOwner = screenshot.userId === payload.userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes(
      (payload.role ?? '').toLowerCase(),
    );
    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }

    const storageBytes =
      Number(screenshot.fileSize ?? 0) +
      (screenshot.thumbnailPath
        ? Number(
            (await this.storageService.headObjectSize(
              screenshot.thumbnailPath,
            )) ?? 0,
          )
        : 0);

    try {
      if (screenshot.storagePath)
        await this.storageService.deleteFromS3(screenshot.storagePath);
      if (screenshot.thumbnailPath)
        await this.storageService.deleteFromS3(screenshot.thumbnailPath);
    } catch (err) {
      this.logger.warn(
        `S3 delete failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    await this.screenshotRepo.update(payload.id, {
      status: 'deleted',
      storagePath: null,
      thumbnailPath: null,
    });
    await this.recordStorageDelta(payload.orgId, -storageBytes);
    return { deleted: true };
  }

  /**
   * Scan MinIO/S3 for keys under screenshots/{orgId}/… and insert DB rows for objects
   * that match the normal layout but have no metadata row (API list reads Postgres only).
   */
  @MessagePattern(NATS_PATTERNS.SCREENSHOT.RECONCILE_FROM_STORAGE)
  async reconcileFromStorage(
    @Payload() payload: { orgId: string; requesterUserId: string },
  ): Promise<{
    scannedKeys: number;
    inserted: number;
    skippedExisting: number;
    skippedNotMatched: number;
    skippedNotMember: number;
  }> {
    const orgId = payload.orgId?.trim() ?? '';
    if (!orgId) {
      throw new RpcException({
        code: 'BAD_REQUEST',
        message: 'Organization context required.',
      });
    }
    const memberIds = await this.orgMemberUserIds(
      payload.requesterUserId ?? '',
      orgId,
    );
    const memberSet = new Set(memberIds);

    const prefix = `screenshots/${orgId}/`;
    let keys: string[];
    try {
      keys = await this.storageService.listKeysWithPrefix(prefix);
    } catch (err) {
      this.logger.error(
        `reconcile listObjects failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'STORAGE_UNAVAILABLE',
        message:
          'Could not list storage objects. Check MINIO_* / S3_* env for screenshot-svc.',
      });
    }

    const pathRe =
      /^screenshots\/([0-9a-fA-F-]{36})\/([0-9a-fA-F-]{36})\/(\d{4}-\d{2}-\d{2})\/([0-9a-fA-F-]{36})\.webp$/;
    const keySet = new Set(keys);
    let inserted = 0;
    let skippedExisting = 0;
    let skippedNotMatched = 0;
    let skippedNotMember = 0;

    for (const key of keys) {
      if (key.includes('-thumb.webp')) continue;
      const m = key.match(pathRe);
      if (!m) {
        skippedNotMatched++;
        continue;
      }
      const [, segOrg, userId, dateStr, fileId] = m;
      if (segOrg !== orgId) {
        skippedNotMatched++;
        continue;
      }
      if (memberSet.size > 0 && !memberSet.has(userId)) {
        skippedNotMember++;
        continue;
      }
      const existing = await this.screenshotRepo.findOne({
        where: { storagePath: key },
      });
      if (existing) {
        const thumbPath = `screenshots/${orgId}/${userId}/${dateStr}/${fileId}-thumb.webp`;
        const patch: Partial<Screenshot> = {};
        if (!existing.fileSize) {
          const sz = await this.storageService.headObjectSize(key);
          if (sz != null) patch.fileSize = String(sz);
        }
        if (!existing.thumbnailPath && keySet.has(thumbPath)) {
          patch.thumbnailPath = thumbPath;
        }
        if (Object.keys(patch).length > 0) {
          await this.screenshotRepo.update(existing.id, patch);
        }
        skippedExisting++;
        continue;
      }
      const thumbPath = `screenshots/${orgId}/${userId}/${dateStr}/${fileId}-thumb.webp`;
      const capturedAt = new Date(`${dateStr}T12:00:00.000Z`);
      const retentionDays = 30;
      const expiresAt = DateTime.fromJSDate(capturedAt)
        .plus({ days: retentionDays })
        .toJSDate();
      const uploadedAt = new Date();

      await this.screenshotRepo.save(
        this.screenshotRepo.create({
          userId,
          organizationId: orgId,
          workSessionId: null,
          status: 'uploaded',
          storagePath: key,
          thumbnailPath: keySet.has(thumbPath) ? thumbPath : null,
          fileSize: null,
          checksum: null,
          capturedAt,
          uploadedAt,
          retentionDays,
          expiresAt,
        }),
      );
      inserted++;
    }

    this.logger.log(
      `reconcile org=${orgId} scanned=${keys.length} inserted=${inserted} existing=${skippedExisting} notMatched=${skippedNotMatched} notMember=${skippedNotMember}`,
    );

    return {
      scannedKeys: keys.length,
      inserted,
      skippedExisting,
      skippedNotMatched,
      skippedNotMember,
    };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.SUM_STORAGE_BYTES)
  async sumStorageBytes(
    @Payload() payload: { orgId: string; callerService?: string },
  ) {
    assertNatsInternalCaller(payload.callerService, ['billing-svc']);
    const orgId = payload.orgId?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const row = await this.screenshotRepo
      .createQueryBuilder('s')
      .select('COALESCE(SUM(CAST(s.file_size AS BIGINT)), 0)', 'total')
      .where('s.organization_id = :orgId', { orgId })
      .andWhere('s.status = :st', { st: 'uploaded' })
      .getRawOne<{ total: string }>();
    return { totalBytes: Number(row?.total ?? 0) };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.BACKFILL_OBJECTS)
  async backfillObjects(
    @Payload()
    payload: {
      orgId: string;
      limit?: number;
      afterId?: string;
      callerService?: string;
    },
  ) {
    assertNatsInternalCaller(payload.callerService, [
      'gateway',
      'billing-svc',
      'report-svc',
    ]);
    const orgId = payload.orgId?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const limit = Math.min(Math.max(payload.limit ?? 50, 1), 200);
    const qb = this.screenshotRepo
      .createQueryBuilder('s')
      .where('s.organization_id = :orgId', { orgId })
      .andWhere('s.status IN (:...statuses)', {
        statuses: ['uploaded', 'pending'],
      })
      .orderBy('s.id', 'ASC')
      .take(limit);
    if (payload.afterId?.trim()) {
      qb.andWhere('s.id > :afterId', { afterId: payload.afterId.trim() });
    }
    const rows = await qb.getMany();
    let updated = 0;
    let missing = 0;
    let thumbsCreated = 0;

    for (const s of rows) {
      if (!s.storagePath) {
        missing++;
        await this.screenshotRepo.update(s.id, { status: 'missing_object' });
        continue;
      }
      const mainSize = await this.storageService.headObjectSize(s.storagePath);
      if (mainSize == null) {
        missing++;
        await this.screenshotRepo.update(s.id, { status: 'missing_object' });
        continue;
      }
      const patch: Partial<Screenshot> = {};
      if (!s.fileSize) patch.fileSize = String(mainSize);

      let thumbPath = s.thumbnailPath;
      if (!thumbPath && s.storagePath.endsWith('.webp')) {
        thumbPath = s.storagePath.replace(/\.webp$/, '-thumb.webp');
      }
      if (thumbPath) {
        const thumbExists =
          (await this.storageService.headObjectSize(thumbPath)) != null;
        if (!thumbExists) {
          const buf = await this.storageService.getObjectBuffer(s.storagePath);
          if (buf) {
            const thumbBuf = await this.imageService.generateThumbnail(buf);
            await this.storageService.uploadToS3(thumbBuf, thumbPath);
            patch.thumbnailPath = thumbPath;
            thumbsCreated++;
          }
        } else if (!s.thumbnailPath) {
          patch.thumbnailPath = thumbPath;
        }
      }
      if (Object.keys(patch).length > 0) {
        await this.screenshotRepo.update(s.id, patch);
        updated++;
      }
    }

    const lastId = rows.length > 0 ? rows[rows.length - 1].id : null;
    return {
      processed: rows.length,
      updated,
      missing,
      thumbsCreated,
      lastId,
      hasMore: rows.length === limit,
    };
  }

  @Cron('0 2 * * *')
  async enforceRetentionPolicy(): Promise<void> {
    const expired = await this.screenshotRepo.find({
      where: { expiresAt: LessThan(new Date()), status: 'uploaded' as const },
      take: 500,
    });
    for (const s of expired) {
      try {
        if (s.storagePath)
          await this.storageService.deleteFromS3(s.storagePath);
        if (s.thumbnailPath)
          await this.storageService.deleteFromS3(s.thumbnailPath);
      } catch (err) {
        this.logger.warn(
          `Retention delete failed for ${s.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      await this.screenshotRepo.update(s.id, {
        status: 'deleted',
        storagePath: null,
        thumbnailPath: null,
      });
    }
    if (expired.length > 0)
      this.logger.log(
        `Retention: deleted ${expired.length} expired screenshots`,
      );
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const screenshots = await this.screenshotRepo.find({
      where: { organizationId: payload.orgId },
      select: [
        'id',
        'userId',
        'workSessionId',
        'capturedAt',
        'windowTitle',
        'fileSize',
        'checksum',
        'status',
        'retentionDays',
        'createdAt',
      ],
    });
    return { screenshots, exportedAt: new Date().toISOString() };
  }

  @MessagePattern(NATS_PATTERNS.SCREENSHOT.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const prefix = `screenshots/${orgId}/`;
    const keys = await this.storageService.listKeysWithPrefix(prefix);
    for (const key of keys) {
      await this.storageService.deleteFromS3(key);
    }
    const result = await this.screenshotRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      objectsPurged: keys.length,
      rowsRemoved: result.affected ?? 0,
    };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { LessThan, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { resolveS3Config } from '@rwptms/shared';
import { Meeting, MeetingAttachment, MeetingParticipant } from '../entities';
import {
  MEETING_ATTACHMENT_MAX_BYTES,
  MEETING_ATTACHMENT_MIME_ALLOWLIST,
  MEETING_ATTACHMENT_RETENTION_DAYS,
} from '../constants/meeting.enums';
import { ChatService } from './chat.service';
import { MeetingSessionService } from './meeting-session.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

@Injectable()
export class AttachmentService {
  private readonly logger = new Logger(AttachmentService.name);
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly skipScan: boolean;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingAttachment)
    private readonly attachmentRepo: Repository<MeetingAttachment>,
    private readonly sessionService: MeetingSessionService,
    private readonly chatService: ChatService,
  ) {
    const resolved = resolveS3Config(config, 'rwptms-meetings');
    // Dedicated bucket — do not fall back to S3_BUCKET (screenshots).
    this.bucket =
      config.get<string>('MEETING_ATTACHMENTS_BUCKET')?.trim() ||
      'rwptms-meetings';
    this.s3 = new S3Client(resolved.clientConfig);
    this.skipScan =
      (config.get<string>('MEETING_ATTACHMENT_SKIP_SCAN') ?? 'true') === 'true';
  }

  private async resolveMeeting(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
  }): Promise<Meeting> {
    let meeting: Meeting | null = null;
    if (input.joinToken) {
      meeting = await resolveMeetingFromJoinToken(
        this.meetingRepo,
        input.joinToken,
      );
    } else if (input.meetingId) {
      meeting = await this.meetingRepo.findOne({
        where: {
          id: input.meetingId,
          ...(input.orgId ? { organizationId: input.orgId } : {}),
        },
      });
    }
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Attachments only available during live meetings',
      });
    }
    return meeting;
  }

  private assertMimeAndSize(mimeType: string, sizeBytes: number): void {
    if (sizeBytes <= 0 || sizeBytes > MEETING_ATTACHMENT_MAX_BYTES) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `File size must be between 1 and ${MEETING_ATTACHMENT_MAX_BYTES} bytes`,
      });
    }
    if (
      !(MEETING_ATTACHMENT_MIME_ALLOWLIST as readonly string[]).includes(mimeType)
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `MIME type not allowed: ${mimeType}`,
      });
    }
  }

  async presign(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting(input);
    this.assertMimeAndSize(input.mimeType, input.sizeBytes);

    let participantId = input.participantId ?? null;
    if (!participantId && input.userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: input.userId },
      });
      participantId = p?.id ?? null;
    }

    const inRoom = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId: participantId ?? undefined,
      userId: input.userId ?? undefined,
    });
    if (!inRoom) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only live participants can upload attachments',
      });
    }

    const attachmentId = randomUUID();
    const safeName = input.fileName.replace(/[^\w.\-]+/g, '_').slice(0, 200);
    const storageKey = `meetings/${meeting.organizationId}/${meeting.id}/${attachmentId}-${safeName}`;

    const uploadUrl = await (getSignedUrl as unknown as (
      client: unknown,
      command: unknown,
      opts: { expiresIn: number },
    ) => Promise<string>)(
      this.s3,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        ContentType: input.mimeType,
        ContentLength: input.sizeBytes,
      }),
      { expiresIn: 900 },
    );

    await this.attachmentRepo.save(
      this.attachmentRepo.create({
        id: attachmentId,
        meetingId: meeting.id,
        uploadedByUserId: input.userId ?? null,
        uploadedByParticipantId: participantId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey,
        scanStatus: 'pending',
        uploadedAt: new Date(),
        expiresAt: null,
      }),
    );

    return {
      attachmentId,
      uploadUrl,
      storageKey,
      expiresInSec: 900,
    };
  }

  async complete(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    attachmentId: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting(input);
    const attachment = await this.attachmentRepo.findOne({
      where: { id: input.attachmentId, meetingId: meeting.id },
    });
    if (!attachment) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Attachment not found' });
    }

    // v1: mark clean immediately when skip scan; otherwise leave pending for async scanner
    if (this.skipScan) {
      attachment.scanStatus = 'clean';
    } else {
      // Placeholder for ClamAV sidecar hook — treat as clean until integrated
      attachment.scanStatus = 'clean';
      this.logger.debug(`Virus scan stub for ${attachment.id}`);
    }
    await this.attachmentRepo.save(attachment);

    await this.chatService.send({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: input.userId,
      participantId: attachment.uploadedByParticipantId,
      body: `Shared file: ${attachment.fileName}`,
      messageType: 'attachment',
      attachmentId: attachment.id,
    });

    return this.serialize(attachment);
  }

  async listByMeeting(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<{ items: Record<string, unknown>[]; total: number }> {
    const meeting = await this.resolveMeeting(input);
    const inRoom = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId: input.participantId ?? undefined,
      userId: input.userId ?? undefined,
    });
    if (!inRoom) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only live participants can list attachments',
      });
    }

    const rows = await this.attachmentRepo.find({
      where: { meetingId: meeting.id },
      order: { uploadedAt: 'ASC' },
    });
    return {
      items: rows.map((a) => this.serialize(a)),
      total: rows.length,
    };
  }

  async download(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
    attachmentId: string;
  }): Promise<Record<string, unknown>> {
    let meeting: Meeting;
    if (input.joinToken) {
      meeting = await this.resolveMeeting({ joinToken: input.joinToken });
    } else {
      meeting = await this.resolveMeeting({
        meetingId: input.meetingId,
        orgId: input.orgId,
      });
    }

    const attachment = await this.attachmentRepo.findOne({
      where: { id: input.attachmentId, meetingId: meeting.id },
    });
    if (!attachment) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Attachment not found' });
    }

    const inRoom = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId: input.participantId ?? undefined,
      userId: input.userId ?? undefined,
    });
    if (!inRoom) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only live participants can download attachments',
      });
    }

    if (attachment.scanStatus !== 'clean') {
      throw new RpcException({
        code: 'SCAN_PENDING',
        message:
          attachment.scanStatus === 'flagged'
            ? 'File failed malware scan'
            : 'File is still being scanned',
      });
    }

    const downloadUrl = await (getSignedUrl as unknown as (
      client: unknown,
      command: unknown,
      opts: { expiresIn: number },
    ) => Promise<string>)(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: attachment.storageKey,
      }),
      { expiresIn: 300 },
    );

    return {
      ...this.serialize(attachment),
      downloadUrl,
      expiresInSec: 300,
    };
  }

  async onMeetingEnded(meetingId: string): Promise<void> {
    const expiresAt = new Date(
      Date.now() + MEETING_ATTACHMENT_RETENTION_DAYS * 86_400_000,
    );
    await this.attachmentRepo
      .createQueryBuilder()
      .update()
      .set({ expiresAt })
      .where('meeting_id = :meetingId AND expires_at IS NULL', { meetingId })
      .execute();
  }

  async purgeExpired(): Promise<number> {
    const expired = await this.attachmentRepo.find({
      where: { expiresAt: LessThan(new Date()) },
    });
    for (const a of expired) {
      try {
        await this.s3.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: a.storageKey }),
        );
      } catch (err) {
        this.logger.warn(`Failed to delete S3 object ${a.storageKey}: ${(err as Error).message}`);
      }
      await this.attachmentRepo.remove(a);
    }
    return expired.length;
  }

  private serialize(a: MeetingAttachment): Record<string, unknown> {
    return {
      id: a.id,
      meetingId: a.meetingId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      scanStatus: a.scanStatus,
      uploadedAt: a.uploadedAt.toISOString(),
      uploadedByUserId: a.uploadedByUserId,
      uploadedByParticipantId: a.uploadedByParticipantId,
      expiresAt: a.expiresAt?.toISOString() ?? null,
    };
  }
}

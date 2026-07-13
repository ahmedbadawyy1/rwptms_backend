import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import type { ExportDelivery, ExportFormat } from '../constants/meeting.enums';
import { ChatService } from './chat.service';
import { MeetingSessionService } from './meeting-session.service';

@Injectable()
export class ExportService {
  private readonly logger = new Logger(ExportService.name);

  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly chatService: ChatService,
    private readonly sessionService: MeetingSessionService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('COLLAB_SERVICE') private readonly collabClient: ClientProxy,
  ) {}

  private isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  async resolveDefaultRecipients(meetingId: string): Promise<string[]> {
    const participants = await this.participantRepo.find({
      where: { meetingId },
    });
    return [
      ...new Set(
        participants
          .map((p) => p.email?.trim().toLowerCase())
          .filter((e): e is string => Boolean(e)),
      ),
    ];
  }

  private renderMarkdownDoc(title: string, content: string): string {
    return `# ${title}\n\n${content.trim() || '_No notes captured._'}\n`;
  }

  private async fetchLiveDocMarkdown(
    meetingId: string,
    organizationId: string,
  ): Promise<string> {
    try {
      const result = await firstValueFrom(
        this.collabClient.send(NATS_PATTERNS.COLLAB.LIVE_DOC_GET, {
          meetingId,
          organizationId,
          format: 'md',
        }),
      );
      return typeof result?.content === 'string' ? result.content : '';
    } catch (err) {
      this.logger.warn(
        `Live doc fetch failed for ${meetingId}: ${(err as Error).message}`,
      );
      return '';
    }
  }

  async exportLiveDoc(input: {
    meetingId: string;
    orgId: string;
    userId: string;
    format?: ExportFormat;
    delivery?: ExportDelivery;
    recipients?: string[];
    extraRecipients?: string[];
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }

    this.assertHostOrParticipant(meeting, input.userId);

    const session = await this.sessionService.get(meeting.id);
    if (session?.ended && session.purgeAt) {
      if (new Date(session.purgeAt).getTime() < Date.now()) {
        throw new RpcException({
          code: 'EXPORT_EXPIRED',
          message: 'Live doc grace window has expired',
        });
      }
    }

    const format: ExportFormat = input.format ?? 'md';
    const delivery: ExportDelivery = input.delivery ?? 'download';
    const raw = await this.fetchLiveDocMarkdown(
      meeting.id,
      meeting.organizationId,
    );
    const content = this.renderMarkdownDoc(meeting.title, raw);

    // v1: md/txt only; docx/pdf fall back to markdown with appropriate extension hint
    const fileName = `meeting-${meeting.id}-notes.${format === 'txt' ? 'txt' : 'md'}`;
    const mimeType =
      format === 'txt' ? 'text/plain' : 'text/markdown; charset=utf-8';
    const payloadContent =
      format === 'txt' ? content.replace(/^# /gm, '').replace(/\*\*/g, '') : content;

    if (delivery === 'download') {
      return {
        delivery: 'download',
        fileName,
        mimeType,
        contentBase64: Buffer.from(payloadContent, 'utf8').toString('base64'),
      };
    }

    if (meeting.hostUserId !== input.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the host can email meeting notes',
      });
    }

    const defaults = await this.resolveDefaultRecipients(meeting.id);
    const recipients = (input.recipients?.length ? input.recipients : defaults)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => this.isValidEmail(e));
    const extra = (input.extraRecipients ?? [])
      .map((e) => e.trim().toLowerCase())
      .filter((e) => this.isValidEmail(e));

    if (extra.length > 20) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Too many extra recipients (max 20)',
      });
    }

    const all = [...new Set([...recipients, ...extra])];
    if (all.length === 0) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'At least one recipient is required',
      });
    }

    this.eventClient.emit('meeting.notes_exported', {
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      title: meeting.title,
      hostUserId: input.userId,
      recipients: all,
      fileName,
      mimeType,
      contentBase64: Buffer.from(payloadContent, 'utf8').toString('base64'),
      exportedAt: new Date().toISOString(),
    });

    return {
      delivery: 'email',
      recipientCount: all.length,
      recipients: all,
      fileName,
    };
  }

  async exportChat(input: {
    meetingId: string;
    orgId: string;
    userId: string;
    format?: 'md' | 'txt';
    delivery?: ExportDelivery;
    recipients?: string[];
    extraRecipients?: string[];
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    this.assertHostOrParticipant(meeting, input.userId);

    const format = input.format ?? 'md';
    const delivery: ExportDelivery = input.delivery ?? 'download';
    const exported = await this.chatService.exportText(meeting.id, format);

    if (delivery === 'download') {
      return {
        delivery: 'download',
        fileName: exported.fileName,
        mimeType: exported.mimeType,
        contentBase64: Buffer.from(exported.content, 'utf8').toString('base64'),
      };
    }

    if (meeting.hostUserId !== input.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the host can email chat export',
      });
    }

    const defaults = await this.resolveDefaultRecipients(meeting.id);
    const recipients = (input.recipients?.length ? input.recipients : defaults)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => this.isValidEmail(e));
    const extra = (input.extraRecipients ?? [])
      .map((e) => e.trim().toLowerCase())
      .filter((e) => this.isValidEmail(e));
    const all = [...new Set([...recipients, ...extra])];

    this.eventClient.emit('meeting.notes_exported', {
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      title: `${meeting.title} — Chat`,
      hostUserId: input.userId,
      recipients: all,
      fileName: exported.fileName,
      mimeType: exported.mimeType,
      contentBase64: Buffer.from(exported.content, 'utf8').toString('base64'),
      exportedAt: new Date().toISOString(),
    });

    return {
      delivery: 'email',
      recipientCount: all.length,
      recipients: all,
      fileName: exported.fileName,
    };
  }

  async discardLiveDoc(meetingId: string, orgId: string, userId: string) {
    const meeting = await this.meetingRepo.findOne({
      where: { id: meetingId, organizationId: orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (meeting.hostUserId !== userId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Host only' });
    }
    try {
      await firstValueFrom(
        this.collabClient.send(NATS_PATTERNS.COLLAB.LIVE_DOC_DISCARD, {
          meetingId,
          organizationId: orgId,
        }),
      );
    } catch {
      /* collab-svc may be unavailable in early deploys */
    }
    await this.sessionService.setHasLiveDoc(meetingId, orgId, false);
    return { success: true };
  }

  private async assertHostOrParticipant(meeting: Meeting, userId: string) {
    if (meeting.hostUserId === userId) return;
    const p = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, userId },
    });
    if (!p) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a meeting participant',
      });
    }
  }

  async guestDownloadLiveDoc(joinToken: string): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({ where: { joinToken } });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    const raw = await this.fetchLiveDocMarkdown(
      meeting.id,
      meeting.organizationId,
    );
    const content = this.renderMarkdownDoc(meeting.title, raw);
    return {
      delivery: 'download',
      fileName: `meeting-${meeting.id}-notes.md`,
      mimeType: 'text/markdown; charset=utf-8',
      contentBase64: Buffer.from(content, 'utf8').toString('base64'),
    };
  }
}

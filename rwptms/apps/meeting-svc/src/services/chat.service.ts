import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { LessThan, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  MEETING_CHAT_TOPIC,
  MEETING_CONTROL_TYPES,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import { Meeting, MeetingChatAudit, MeetingParticipant } from '../entities';
import {
  MEETING_CHAT_AUDIT_RETENTION_HOURS,
  MEETING_CHAT_HISTORY_LIMIT,
  type ChatMessageType,
} from '../constants/meeting.enums';
import {
  MeetingSessionService,
  primaryLivekitIdentity,
  type SessionChatMessage,
} from './meeting-session.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingChatAudit)
    private readonly auditRepo: Repository<MeetingChatAudit>,
    private readonly sessionService: MeetingSessionService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  private async assertLiveMeeting(meetingId: string): Promise<Meeting> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (meeting.status === 'cancelled') {
      throw new RpcException({ code: 'MEETING_ENDED', message: 'Meeting cancelled' });
    }
    return meeting;
  }

  async send(input: {
    meetingId?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
    displayName?: string | null;
    body: string;
    messageType?: ChatMessageType;
    attachmentId?: string | null;
    replyTo?: string | null;
    joinToken?: string;
  }): Promise<SessionChatMessage> {
    let meeting: Meeting;
    if (input.joinToken) {
      meeting = await resolveMeetingFromJoinToken(
        this.meetingRepo,
        input.joinToken,
      );
    } else {
      if (!input.meetingId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'meetingId or joinToken required',
        });
      }
      meeting = await this.assertLiveMeeting(input.meetingId);
      if (input.orgId && meeting.organizationId !== input.orgId) {
        throw new RpcException({ code: 'FORBIDDEN', message: 'Wrong organization' });
      }
    }

    if (meeting.status !== 'live' && meeting.status !== 'ended') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Chat is only available during a live meeting session',
      });
    }

    const body = (input.body ?? '').trim();
    if (!body && input.messageType !== 'attachment') {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'Message body required' });
    }

    let participantId = input.participantId ?? null;
    if (!participantId && input.userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: input.userId },
      });
      participantId = p?.id ?? null;
    }

    const active = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId: participantId ?? undefined,
      userId: input.userId ?? undefined,
    });
    // Allow system messages and grace-window exports after end without active roster
    if (
      input.messageType !== 'system' &&
      meeting.status === 'live' &&
      !active &&
      !input.userId
    ) {
      // Guests must be in session
      if (!(await this.sessionService.isActiveParticipant(meeting.id, {
        participantId: participantId ?? undefined,
      }))) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'You must be in the meeting to chat',
        });
      }
    }

    const replyTo = input.replyTo?.trim() || null;
    if (replyTo) {
      const history = await this.sessionService.getChatHistory(meeting.id);
      const exists = history.some((row) => row.id === replyTo);
      if (!exists) {
        const audited = await this.auditRepo.findOne({
          where: { id: replyTo, meetingId: meeting.id },
        });
        if (!audited) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'replyTo must reference a message in this meeting',
          });
        }
      }
    }
    const message: SessionChatMessage = {
      id: randomUUID(),
      meetingId: meeting.id,
      senderParticipantId: participantId,
      senderUserId: input.userId ?? null,
      guestDisplayName: input.userId ? null : (input.displayName ?? null),
      body: body || '[attachment]',
      messageType: input.messageType ?? 'text',
      attachmentId: input.attachmentId ?? null,
      replyTo,
      sentAt: new Date().toISOString(),
    };

    await this.sessionService.appendChat(
      meeting.id,
      meeting.organizationId,
      message,
    );

    const purgeAt = new Date(
      Date.now() + MEETING_CHAT_AUDIT_RETENTION_HOURS * 3_600_000,
    );
    await this.auditRepo.save(
      this.auditRepo.create({
        id: message.id,
        meetingId: meeting.id,
        senderUserId: message.senderUserId,
        guestDisplayName: message.guestDisplayName,
        body: message.body,
        messageType: message.messageType,
        sentAt: new Date(message.sentAt),
        purgeAt,
      }),
    );

    await this.broadcastChatMessage(meeting, message);
    return message;
  }

  private async broadcastChatMessage(
    meeting: Meeting,
    message: SessionChatMessage,
  ): Promise<void> {
    try {
      const roster = await this.sessionService.listParticipants(meeting.id);
      const live = roster.find(
        (row) =>
          (message.senderParticipantId &&
            row.participantId === message.senderParticipantId) ||
          (message.senderUserId && row.userId === message.senderUserId),
      );
      const participant = message.senderParticipantId
        ? await this.participantRepo.findOne({
            where: { id: message.senderParticipantId, meetingId: meeting.id },
          })
        : message.senderUserId
          ? await this.participantRepo.findOne({
              where: { meetingId: meeting.id, userId: message.senderUserId },
            })
          : null;
      const senderIdentity =
        live?.identity ||
        (message.senderUserId
          ? primaryLivekitIdentity(message.senderUserId)
          : message.senderParticipantId
            ? participant?.identityType === 'GUEST'
              ? `guest-${message.senderParticipantId}`
              : participant?.role === 'host' && !participant.userId
                ? `host-${message.senderParticipantId}`
                : participant?.userId
                  ? primaryLivekitIdentity(participant.userId)
                  : `user-${message.senderParticipantId}`
            : 'system');
      const senderName =
        live?.displayName ||
        participant?.displayName ||
        message.guestDisplayName ||
        message.senderUserId ||
        (message.messageType === 'system' ? 'System' : 'Participant');
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.CHAT_MESSAGE,
          meetingId: meeting.id,
          id: message.id,
          senderIdentity,
          senderName,
          senderParticipantId: message.senderParticipantId ?? null,
          body: message.body,
          createdAt: message.sentAt,
          replyTo: message.replyTo ?? null,
          message: {
            id: message.id,
            senderParticipantId: message.senderParticipantId ?? null,
            senderIdentity,
            senderName,
            body: message.body,
            createdAt: message.sentAt,
            ...(message.replyTo ? { replyTo: message.replyTo } : {}),
          },
        },
        MEETING_CHAT_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `Chat broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  async history(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    limit?: number;
  }): Promise<SessionChatMessage[]> {
    let meetingId = input.meetingId;
    if (input.joinToken) {
      const meeting = await resolveMeetingFromJoinToken(
        this.meetingRepo,
        input.joinToken,
      );
      meetingId = meeting.id;
    }
    if (!meetingId) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'meetingId required' });
    }
    return this.sessionService.getChatHistory(
      meetingId,
      input.limit ?? MEETING_CHAT_HISTORY_LIMIT,
    );
  }

  async exportText(meetingId: string, format: 'txt' | 'md' = 'md'): Promise<{
    content: string;
    fileName: string;
    mimeType: string;
  }> {
    const chat = await this.sessionService.getChatHistory(meetingId);
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    const title = meeting?.title ?? meetingId;
    const lines = chat.map((m) => {
      const who =
        m.guestDisplayName ||
        m.senderUserId ||
        (m.messageType === 'system' ? 'System' : 'Participant');
      const ts = m.sentAt;
      if (format === 'md') {
        return `- **${who}** (${ts}): ${m.body}`;
      }
      return `[${ts}] ${who}: ${m.body}`;
    });
    const header =
      format === 'md'
        ? `# Chat — ${title}\n\n`
        : `Chat — ${title}\n${'='.repeat(40)}\n\n`;
    const content = header + lines.join('\n') + '\n';
    return {
      content,
      fileName: `meeting-${meetingId}-chat.${format}`,
      mimeType: format === 'md' ? 'text/markdown' : 'text/plain',
    };
  }

  async exportStructured(meetingId: string): Promise<{
    meetingTitle: string;
    messages: Array<{
      id: string;
      senderLabel: string;
      sentAt: string;
      body: string;
      messageType: ChatMessageType;
      attachmentId: string | null;
      senderUserId: string | null;
      senderParticipantId: string | null;
    }>;
  }> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    const chat = await this.sessionService.getChatHistory(meetingId);
    const participants = await this.participantRepo.find({
      where: { meetingId },
    });
    const byId = new Map(participants.map((p) => [p.id, p]));
    const byUserId = new Map(
      participants
        .filter((p) => p.userId)
        .map((p) => [p.userId as string, p]),
    );

    const messages = chat.map((m) => {
      const fromParticipant =
        (m.senderParticipantId && byId.get(m.senderParticipantId)) ||
        (m.senderUserId && byUserId.get(m.senderUserId)) ||
        null;
      const senderLabel =
        m.guestDisplayName ||
        fromParticipant?.displayName ||
        fromParticipant?.email ||
        m.senderUserId ||
        (m.messageType === 'system' ? 'System' : 'Participant');
      return {
        id: m.id,
        senderLabel,
        sentAt: m.sentAt,
        body: m.body,
        messageType: m.messageType,
        attachmentId: m.attachmentId ?? null,
        senderUserId: m.senderUserId ?? null,
        senderParticipantId: m.senderParticipantId ?? null,
      };
    });

    return {
      meetingTitle: meeting?.title ?? meetingId,
      messages,
    };
  }

  async purgeExpiredAudit(): Promise<number> {
    const result = await this.auditRepo.delete({
      purgeAt: LessThan(new Date()),
    });
    return result.affected ?? 0;
  }
}

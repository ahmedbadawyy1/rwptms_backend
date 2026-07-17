import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { LessThan, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { Meeting, MeetingChatAudit, MeetingParticipant } from '../entities';
import {
  MEETING_CHAT_AUDIT_RETENTION_HOURS,
  MEETING_CHAT_HISTORY_LIMIT,
  type ChatMessageType,
} from '../constants/meeting.enums';
import {
  MeetingSessionService,
  type SessionChatMessage,
} from './meeting-session.service';

@Injectable()
export class ChatService {
  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingChatAudit)
    private readonly auditRepo: Repository<MeetingChatAudit>,
    private readonly sessionService: MeetingSessionService,
  ) {}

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
    joinToken?: string;
  }): Promise<SessionChatMessage> {
    let meeting: Meeting;
    if (input.joinToken) {
      const found = await this.meetingRepo.findOne({
        where: { joinToken: input.joinToken },
      });
      if (!found) {
        throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
      }
      meeting = found;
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

    const message: SessionChatMessage = {
      id: randomUUID(),
      meetingId: meeting.id,
      senderParticipantId: participantId,
      senderUserId: input.userId ?? null,
      guestDisplayName: input.userId ? null : (input.displayName ?? null),
      body: body || '[attachment]',
      messageType: input.messageType ?? 'text',
      attachmentId: input.attachmentId ?? null,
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

    return message;
  }

  async history(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    limit?: number;
  }): Promise<SessionChatMessage[]> {
    let meetingId = input.meetingId;
    if (input.joinToken) {
      const meeting = await this.meetingRepo.findOne({
        where: { joinToken: input.joinToken },
      });
      if (!meeting) {
        throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
      }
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

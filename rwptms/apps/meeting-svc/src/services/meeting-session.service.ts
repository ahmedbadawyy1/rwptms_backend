import { Injectable, Logger } from '@nestjs/common';
import {
  MEETING_CHAT_HISTORY_LIMIT,
  MEETING_SESSION_GRACE_MINUTES,
  type ChatMessageType,
} from '../constants/meeting.enums';
import { RedisService } from './redis.service';

export interface SessionParticipant {
  participantId: string;
  userId?: string | null;
  displayName: string;
  identity: string;
  joinedAt: string;
}

export interface SessionChatMessage {
  id: string;
  meetingId: string;
  senderParticipantId?: string | null;
  senderUserId?: string | null;
  guestDisplayName?: string | null;
  body: string;
  messageType: ChatMessageType;
  attachmentId?: string | null;
  sentAt: string;
}

export interface LiveDocWriteRequest {
  participantId: string;
  displayName: string;
  requestedAt: string;
}

/** Same shape as live-doc write requests; whiteboard uses exclusive editor. */
export type WhiteboardWriteRequest = LiveDocWriteRequest;

export interface MeetingLiveSession {
  meetingId: string;
  organizationId: string;
  startedAt: string;
  purgeAt?: string | null;
  ended: boolean;
  participants: Record<string, SessionParticipant>;
  handsRaised: Record<string, number>;
  chat: SessionChatMessage[];
  hasLiveDoc: boolean;
  hasWhiteboard: boolean;
  whiteboardId?: string | null;
  /** Participant IDs granted live-doc write access by the host. */
  liveDocEditors: string[];
  /** Pending write-access requests from viewers. */
  liveDocWriteRequests: LiveDocWriteRequest[];
  /**
   * Exclusive non-host whiteboard editor (at most one).
   * Host always can write; viewers request and host grants/revokes.
   */
  whiteboardEditorId: string | null;
  /** Pending whiteboard write-access requests from viewers. */
  whiteboardWriteRequests: WhiteboardWriteRequest[];
  recording: {
    recordingId: string;
    status: string;
    startedAt: string;
    startedByUserId: string;
  } | null;
  moderation: {
    muteAllActive: boolean;
    allowParticipantsToUnmute: boolean;
    mutedByHost: string[];
  };
}

@Injectable()
export class MeetingSessionService {
  private readonly logger = new Logger(MeetingSessionService.name);
  private readonly memoryFallback = new Map<string, MeetingLiveSession>();

  constructor(private readonly redis: RedisService) {}

  private key(meetingId: string): string {
    return `meeting:session:${meetingId}`;
  }

  private defaultTtlSec(): number {
    // Live meeting + grace + buffer
    return (4 * 60 + MEETING_SESSION_GRACE_MINUTES) * 60;
  }

  private emptySession(
    meetingId: string,
    organizationId: string,
  ): MeetingLiveSession {
    return {
      meetingId,
      organizationId,
      startedAt: new Date().toISOString(),
      purgeAt: null,
      ended: false,
      participants: {},
      handsRaised: {},
      chat: [],
      hasLiveDoc: false,
      hasWhiteboard: false,
      whiteboardId: null,
      liveDocEditors: [],
      liveDocWriteRequests: [],
      whiteboardEditorId: null,
      whiteboardWriteRequests: [],
      recording: null,
      moderation: {
        muteAllActive: false,
        allowParticipantsToUnmute: true,
        mutedByHost: [],
      },
    };
  }

  /** Normalize sessions created before live-doc permission fields existed. */
  private normalize(session: MeetingLiveSession): MeetingLiveSession {
    if (!Array.isArray(session.liveDocEditors)) {
      session.liveDocEditors = [];
    }
    if (!Array.isArray(session.liveDocWriteRequests)) {
      session.liveDocWriteRequests = [];
    }
    if (session.whiteboardEditorId === undefined) {
      session.whiteboardEditorId = null;
    }
    if (!Array.isArray(session.whiteboardWriteRequests)) {
      session.whiteboardWriteRequests = [];
    }
    if (!session.recording) {
      session.recording = null;
    }
    if (!session.moderation) {
      session.moderation = {
        muteAllActive: false,
        allowParticipantsToUnmute: true,
        mutedByHost: [],
      };
    }
    if (!Array.isArray(session.moderation.mutedByHost)) {
      session.moderation.mutedByHost = [];
    }
    return session;
  }

  async get(meetingId: string): Promise<MeetingLiveSession | null> {
    try {
      const raw = await this.redis.get(this.key(meetingId));
      if (raw) return this.normalize(JSON.parse(raw) as MeetingLiveSession);
    } catch (err) {
      this.logger.warn(`Redis get failed, using memory: ${(err as Error).message}`);
    }
    const mem = this.memoryFallback.get(meetingId);
    return mem ? this.normalize(mem) : null;
  }

  async getOrCreate(
    meetingId: string,
    organizationId: string,
  ): Promise<MeetingLiveSession> {
    const existing = await this.get(meetingId);
    if (existing) return existing;
    const session = this.emptySession(meetingId, organizationId);
    await this.save(session);
    return session;
  }

  async save(session: MeetingLiveSession, ttlSec?: number): Promise<void> {
    const ttl = ttlSec ?? this.defaultTtlSec();
    this.memoryFallback.set(session.meetingId, session);
    try {
      await this.redis.set(
        this.key(session.meetingId),
        JSON.stringify(session),
        ttl,
      );
    } catch (err) {
      this.logger.warn(`Redis set failed: ${(err as Error).message}`);
    }
  }

  async addParticipant(
    meetingId: string,
    organizationId: string,
    participant: SessionParticipant,
  ): Promise<MeetingLiveSession> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.participants[participant.participantId] = participant;
    session.ended = false;
    session.purgeAt = null;
    await this.save(session);
    return session;
  }

  async removeParticipant(
    meetingId: string,
    participantIdOrIdentity: string,
  ): Promise<MeetingLiveSession | null> {
    const session = await this.get(meetingId);
    if (!session) return null;

    let removedId: string | null = null;
    for (const [id, p] of Object.entries(session.participants)) {
      if (
        id === participantIdOrIdentity ||
        p.identity === participantIdOrIdentity ||
        p.userId === participantIdOrIdentity
      ) {
        removedId = id;
        break;
      }
    }
    if (removedId) {
      delete session.participants[removedId];
      delete session.handsRaised[removedId];
      session.liveDocEditors = session.liveDocEditors.filter(
        (id) => id !== removedId,
      );
      session.liveDocWriteRequests = session.liveDocWriteRequests.filter(
        (r) => r.participantId !== removedId,
      );
      if (session.whiteboardEditorId === removedId) {
        session.whiteboardEditorId = null;
      }
      session.whiteboardWriteRequests = session.whiteboardWriteRequests.filter(
        (r) => r.participantId !== removedId,
      );
      session.moderation.mutedByHost = session.moderation.mutedByHost.filter(
        (id) => id !== removedId,
      );
      await this.save(session);
    }
    return session;
  }

  async isActiveParticipant(
    meetingId: string,
    opts: {
      participantId?: string;
      userId?: string;
      identity?: string;
    },
  ): Promise<boolean> {
    const session = await this.get(meetingId);
    if (!session || session.ended) return false;
    return Object.values(session.participants).some((p) => {
      if (opts.participantId && p.participantId === opts.participantId) return true;
      if (opts.userId && p.userId === opts.userId) return true;
      if (opts.identity && p.identity === opts.identity) return true;
      return false;
    });
  }

  async appendChat(
    meetingId: string,
    organizationId: string,
    message: SessionChatMessage,
  ): Promise<SessionChatMessage[]> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.chat.push(message);
    if (session.chat.length > MEETING_CHAT_HISTORY_LIMIT) {
      session.chat = session.chat.slice(-MEETING_CHAT_HISTORY_LIMIT);
    }
    await this.save(session);
    return session.chat;
  }

  async getChatHistory(
    meetingId: string,
    limit = MEETING_CHAT_HISTORY_LIMIT,
  ): Promise<SessionChatMessage[]> {
    const session = await this.get(meetingId);
    if (!session) return [];
    return session.chat.slice(-limit);
  }

  async setHandRaised(
    meetingId: string,
    participantId: string,
    raised: boolean,
  ): Promise<Record<string, number>> {
    const session = await this.get(meetingId);
    if (!session) return {};
    if (raised) {
      const next =
        Math.max(0, ...Object.values(session.handsRaised).map(Number)) + 1;
      session.handsRaised[participantId] = next;
    } else {
      delete session.handsRaised[participantId];
    }
    await this.save(session);
    return session.handsRaised;
  }

  async markEnded(meetingId: string): Promise<MeetingLiveSession | null> {
    const session = await this.get(meetingId);
    if (!session) return null;
    session.ended = true;
    const purgeAt = new Date(
      Date.now() + MEETING_SESSION_GRACE_MINUTES * 60_000,
    );
    session.purgeAt = purgeAt.toISOString();
    const ttlSec = MEETING_SESSION_GRACE_MINUTES * 60 + 60;
    await this.save(session, ttlSec);
    return session;
  }

  async setWhiteboard(
    meetingId: string,
    organizationId: string,
    whiteboardId: string,
  ): Promise<void> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.hasWhiteboard = true;
    session.whiteboardId = whiteboardId;
    await this.save(session);
  }

  async setHasLiveDoc(
    meetingId: string,
    organizationId: string,
    hasLiveDoc: boolean,
  ): Promise<void> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.hasLiveDoc = hasLiveDoc;
    await this.save(session);
  }

  async setRecordingState(
    meetingId: string,
    organizationId: string,
    recording: MeetingLiveSession['recording'],
  ): Promise<void> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.recording = recording;
    await this.save(session);
  }

  async getModerationState(
    meetingId: string,
  ): Promise<MeetingLiveSession['moderation']> {
    const session = await this.get(meetingId);
    return (
      session?.moderation ?? {
        muteAllActive: false,
        allowParticipantsToUnmute: true,
        mutedByHost: [],
      }
    );
  }

  async setModerationState(
    meetingId: string,
    organizationId: string,
    moderation: Partial<MeetingLiveSession['moderation']>,
  ): Promise<MeetingLiveSession['moderation']> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.moderation = {
      ...session.moderation,
      ...moderation,
      mutedByHost:
        moderation.mutedByHost ?? session.moderation.mutedByHost ?? [],
    };
    await this.save(session);
    return session.moderation;
  }

  async purge(meetingId: string): Promise<void> {
    this.memoryFallback.delete(meetingId);
    try {
      await this.redis.del(this.key(meetingId));
    } catch (err) {
      this.logger.warn(`Redis del failed: ${(err as Error).message}`);
    }
  }

  async activeCount(meetingId: string): Promise<number> {
    const session = await this.get(meetingId);
    return session ? Object.keys(session.participants).length : 0;
  }

  async listParticipants(meetingId: string): Promise<SessionParticipant[]> {
    const session = await this.get(meetingId);
    return session ? Object.values(session.participants) : [];
  }
}

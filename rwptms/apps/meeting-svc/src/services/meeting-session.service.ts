import { Injectable, Logger } from '@nestjs/common';
import {
  MEETING_CHAT_HISTORY_LIMIT,
  MEETING_SESSION_GRACE_MINUTES,
  type ChatMessageType,
} from '../constants/meeting.enums';
import { RedisService } from './redis.service';

export type MeetingDevicePlatform =
  | 'web'
  | 'ios'
  | 'android'
  | 'desktop'
  | 'unknown';

export type MeetingDeviceRole = 'primary' | 'secondary';

export interface MeetingDeviceSession {
  sessionId: string;
  participantId: string;
  userId: string;
  identity: string;
  deviceLabel: string;
  platform: MeetingDevicePlatform;
  role: MeetingDeviceRole;
  connectedAt: string;
  lastSeenAt: string;
  micEnabled?: boolean;
  cameraEnabled?: boolean;
  speakerEnabled?: boolean;
}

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

export type WaitingTicketStatus = 'waiting' | 'admitted' | 'denied';

export interface MeetingWaitingTicket {
  ticketId: string;
  status: WaitingTicketStatus;
  displayName: string;
  email?: string | null;
  userId?: string | null;
  participantId?: string | null;
  isGuest: boolean;
  requestedAt: string;
  resolvedAt?: string | null;
  joinContext?: Record<string, unknown>;
}

export interface MeetingLiveSession {
  meetingId: string;
  organizationId: string;
  startedAt: string;
  purgeAt?: string | null;
  ended: boolean;
  waitingTickets: Record<string, MeetingWaitingTicket>;
  participants: Record<string, SessionParticipant>;
  /** Per-device sessions for authenticated multi-device UX. */
  devices: Record<string, MeetingDeviceSession>;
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

/** Max concurrent device sessions per authenticated user in one meeting. */
export const MAX_DEVICE_SESSIONS_PER_USER = 3;
/** Sessions without heartbeat older than this are treated as stale. */
export const DEVICE_SESSION_STALE_MS = 2 * 60 * 1000;

export function primaryLivekitIdentity(userId: string): string {
  return `u:${userId}`;
}

export function additionalLivekitIdentity(
  userId: string,
  sessionId: string,
): string {
  return `u:${userId}:s:${sessionId}`;
}

/** Resolve userId from LiveKit identity (supports legacy bare userId). */
export function userIdFromLivekitIdentity(identity: string): string | null {
  if (identity.startsWith('guest-')) return null;
  if (identity.startsWith('u:')) {
    const rest = identity.slice(2);
    const sid = rest.indexOf(':s:');
    return sid >= 0 ? rest.slice(0, sid) : rest;
  }
  // Legacy: identity was raw userId
  return identity;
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
      waitingTickets: {},
      participants: {},
      devices: {},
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
    if (!session.devices || typeof session.devices !== 'object') {
      session.devices = {};
    }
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
    if (!session.waitingTickets || typeof session.waitingTickets !== 'object') {
      session.waitingTickets = {};
    }
    return session;
  }

  async addWaitingTicket(
    meetingId: string,
    organizationId: string,
    ticket: MeetingWaitingTicket,
  ): Promise<MeetingWaitingTicket> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.waitingTickets[ticket.ticketId] = ticket;
    await this.save(session);
    return ticket;
  }

  async getWaitingTicket(
    meetingId: string,
    ticketId: string,
  ): Promise<MeetingWaitingTicket | null> {
    const session = await this.get(meetingId);
    return session?.waitingTickets[ticketId] ?? null;
  }

  async listWaitingTickets(
    meetingId: string,
    status: WaitingTicketStatus = 'waiting',
  ): Promise<MeetingWaitingTicket[]> {
    const session = await this.get(meetingId);
    if (!session) return [];
    return Object.values(session.waitingTickets).filter(
      (t) => t.status === status,
    );
  }

  async updateWaitingTicket(
    meetingId: string,
    organizationId: string,
    ticketId: string,
    patch: Partial<MeetingWaitingTicket>,
  ): Promise<MeetingWaitingTicket | null> {
    const session = await this.getOrCreate(meetingId, organizationId);
    const existing = session.waitingTickets[ticketId];
    if (!existing) return null;
    session.waitingTickets[ticketId] = { ...existing, ...patch };
    await this.save(session);
    return session.waitingTickets[ticketId];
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

  /** Active (non-stale) device sessions for a user. */
  async getDevicesForUser(
    meetingId: string,
    userId: string,
    opts?: { pruneStale?: boolean },
  ): Promise<MeetingDeviceSession[]> {
    const session = await this.get(meetingId);
    if (!session || session.ended) return [];
    if (opts?.pruneStale !== false) {
      await this.pruneStaleDevices(meetingId);
    }
    const fresh = (await this.get(meetingId)) ?? session;
    return Object.values(fresh.devices).filter((d) => d.userId === userId);
  }

  async getDeviceBySessionId(
    meetingId: string,
    sessionId: string,
  ): Promise<MeetingDeviceSession | null> {
    const session = await this.get(meetingId);
    return session?.devices[sessionId] ?? null;
  }

  async getDeviceByIdentity(
    meetingId: string,
    identity: string,
  ): Promise<MeetingDeviceSession | null> {
    const session = await this.get(meetingId);
    if (!session) return null;
    return (
      Object.values(session.devices).find((d) => d.identity === identity) ??
      null
    );
  }

  async upsertDeviceSession(
    meetingId: string,
    organizationId: string,
    device: MeetingDeviceSession,
  ): Promise<MeetingLiveSession> {
    const session = await this.getOrCreate(meetingId, organizationId);
    session.devices[device.sessionId] = device;
    session.ended = false;
    session.purgeAt = null;
    await this.save(session);
    return session;
  }

  async removeDeviceSession(
    meetingId: string,
    sessionId: string,
  ): Promise<{
    session: MeetingLiveSession | null;
    removed: MeetingDeviceSession | null;
    remainingForUser: number;
  }> {
    const session = await this.get(meetingId);
    if (!session) {
      return { session: null, removed: null, remainingForUser: 0 };
    }
    const removed = session.devices[sessionId] ?? null;
    if (removed) {
      delete session.devices[sessionId];
      await this.save(session);
    }
    const remainingForUser = removed
      ? Object.values(session.devices).filter((d) => d.userId === removed.userId)
          .length
      : 0;
    return { session, removed, remainingForUser };
  }

  async removeDevicesForUser(
    meetingId: string,
    userId: string,
    exceptSessionId?: string,
  ): Promise<MeetingDeviceSession[]> {
    const session = await this.get(meetingId);
    if (!session) return [];
    const removed: MeetingDeviceSession[] = [];
    for (const [id, d] of Object.entries(session.devices)) {
      if (d.userId === userId && id !== exceptSessionId) {
        removed.push(d);
        delete session.devices[id];
      }
    }
    if (removed.length) await this.save(session);
    return removed;
  }

  async touchDeviceSession(
    meetingId: string,
    sessionId: string,
    patch?: Partial<
      Pick<
        MeetingDeviceSession,
        'micEnabled' | 'cameraEnabled' | 'speakerEnabled' | 'deviceLabel'
      >
    >,
  ): Promise<MeetingDeviceSession | null> {
    const session = await this.get(meetingId);
    if (!session?.devices[sessionId]) return null;
    const device = session.devices[sessionId];
    device.lastSeenAt = new Date().toISOString();
    if (patch?.micEnabled !== undefined) device.micEnabled = patch.micEnabled;
    if (patch?.cameraEnabled !== undefined) {
      device.cameraEnabled = patch.cameraEnabled;
    }
    if (patch?.speakerEnabled !== undefined) {
      device.speakerEnabled = patch.speakerEnabled;
    }
    if (patch?.deviceLabel !== undefined) device.deviceLabel = patch.deviceLabel;
    session.devices[sessionId] = device;
    await this.save(session);
    return device;
  }

  async pruneStaleDevices(meetingId: string): Promise<number> {
    const session = await this.get(meetingId);
    if (!session) return 0;
    const now = Date.now();
    let pruned = 0;
    for (const [id, d] of Object.entries(session.devices)) {
      const last = new Date(d.lastSeenAt).getTime();
      if (!Number.isFinite(last) || now - last > DEVICE_SESSION_STALE_MS) {
        delete session.devices[id];
        pruned += 1;
      }
    }
    if (pruned) await this.save(session);
    return pruned;
  }

  /** Unique people with at least one active device (or fallback participant seats). */
  async activePeopleCount(meetingId: string): Promise<number> {
    await this.pruneStaleDevices(meetingId);
    const session = await this.get(meetingId);
    if (!session) return 0;
    const deviceUsers = new Set(
      Object.values(session.devices).map((d) => d.userId),
    );
    if (deviceUsers.size > 0) {
      // Include guest participants (no devices map entry) still in roster
      for (const p of Object.values(session.participants)) {
        if (!p.userId) deviceUsers.add(p.participantId);
      }
      return deviceUsers.size;
    }
    return Object.keys(session.participants).length;
  }
}

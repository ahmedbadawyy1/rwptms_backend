import { Injectable, Logger } from '@nestjs/common';
import {
  MEETING_CHAT_HISTORY_LIMIT,
  MEETING_SESSION_GRACE_MINUTES,
  type ChatMessageType,
} from '../constants/meeting.enums';
import {
  ADD_PARTICIPANT_LUA,
  APPEND_CHAT_LUA,
  HSET_WAITING_LUA,
  REDEEM_WAITING_TICKET_LUA,
  INIT_SESSION_LUA,
  MIGRATE_LEGACY_SESSION_LUA,
  PATCH_META_LUA,
  PATCH_MODERATION_LUA,
  PRUNE_STALE_DEVICES_LUA,
  REMOVE_DEVICE_LUA,
  REMOVE_DEVICES_FOR_USER_LUA,
  REMOVE_PARTICIPANT_LUA,
  SAVE_SESSION_LUA,
  CLEAR_HANDS_LUA,
  SET_HAND_LUA,
  TOUCH_DEVICE_LUA,
  UPSERT_DEVICE_LUA,
} from './meeting-session.lua';
import { parseLivekitIdentity } from '../utils/livekit-identity.util';
import { BoundedTtlLruCache } from './bounded-ttl-lru';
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
  /** LiveKit participant.sid for the currently connected peer. */
  livekitSid?: string;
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
  replyTo?: string | null;
  sentAt: string;
}

export interface LiveDocWriteRequest {
  participantId: string;
  displayName: string;
  requestedAt: string;
}

/** Same shape as live-doc write requests; whiteboard uses exclusive editor. */
export type WhiteboardWriteRequest = LiveDocWriteRequest;

export type WaitingTicketStatus =
  | 'waiting'
  | 'admitted'
  | 'denied'
  | 'redeemed';

export interface MeetingWaitingTicket {
  ticketId: string;
  status: WaitingTicketStatus;
  displayName: string;
  email?: string | null;
  userId?: string | null;
  participantId?: string | null;
  taskioIdentityId?: string | null;
  isGuest: boolean;
  requestedAt: string;
  resolvedAt?: string | null;
  joinContext?: Record<string, unknown>;
  ticketSecretHash?: string | null;
  redeemedAt?: string | null;
  redeemCaller?: string | null;
  joinPayload?: Record<string, unknown> | null;
}

export const WAITING_TICKET_REPLAY_WINDOW_MS = 60_000;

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
/** Non-production Redis outage cache: max live meeting sessions kept in memory. */
export const MEETING_SESSION_MEMORY_FALLBACK_MAX = 512;

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function memoryFallbackEnabled(): boolean {
  return process.env.NODE_ENV !== 'production';
}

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
  const parsed = parseLivekitIdentity(identity);
  if (
    parsed.kind === 'guest' ||
    parsed.kind === 'meet_host' ||
    parsed.kind === 'meet_user'
  ) {
    return null;
  }
  return parsed.userId || null;
}

@Injectable()
export class MeetingSessionService {
  private readonly logger = new Logger(MeetingSessionService.name);
  private readonly memoryFallback: BoundedTtlLruCache<MeetingLiveSession> | null;

  constructor(private readonly redis: RedisService) {
    this.memoryFallback = memoryFallbackEnabled()
      ? new BoundedTtlLruCache<MeetingLiveSession>(
          positiveInt(
            process.env.MEETING_SESSION_MEMORY_FALLBACK_MAX,
            MEETING_SESSION_MEMORY_FALLBACK_MAX,
          ),
          this.defaultTtlSec() * 1000,
        )
      : null;
  }

  private key(meetingId: string): string {
    return `meeting:session:${meetingId}`;
  }

  sessionKeys(meetingId: string): string[] {
    const base = this.key(meetingId);
    return [
      base,
      `${base}:meta`,
      `${base}:participants`,
      `${base}:devices`,
      `${base}:identity`,
      `${base}:waiting`,
      `${base}:hands`,
      `${base}:chat`,
      `${base}:moderation`,
    ];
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
    if (!session.participants || typeof session.participants !== 'object') {
      session.participants = {};
    }
    if (!session.handsRaised || typeof session.handsRaised !== 'object') {
      session.handsRaised = {};
    }
    if (!Array.isArray(session.chat)) {
      session.chat = [];
    }
    return session;
  }

  private parseJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private parseHashJson<T>(raw: Record<string, string>): Record<string, T> {
    const out: Record<string, T> = {};
    for (const [field, value] of Object.entries(raw)) {
      out[field] = this.parseJson<T>(value, {} as T);
    }
    return out;
  }

  private flag(value: string | undefined, fallback = false): boolean {
    if (value == null || value === '') return fallback;
    return value === '1' || value === 'true';
  }

  private async evalSession(
    meetingId: string,
    script: string,
    args: Array<string | number> = [],
  ): Promise<unknown> {
    return this.redis.eval(script, this.sessionKeys(meetingId), args);
  }

  private async migrateLegacy(meetingId: string, ttlSec?: number): Promise<void> {
    await this.evalSession(meetingId, MIGRATE_LEGACY_SESSION_LUA, [
      ttlSec ?? this.defaultTtlSec(),
    ]);
  }

  private async assemble(meetingId: string): Promise<MeetingLiveSession | null> {
    const keys = this.sessionKeys(meetingId);
    const meta = await this.redis.hgetall(keys[1]);
    if (!meta.organizationId && !meta.startedAt && !meta.meetingId) {
      return null;
    }
    const [
      participants,
      devices,
      waiting,
      hands,
      chatRaw,
      moderation,
    ] = await Promise.all([
      this.redis.hgetall(keys[2]),
      this.redis.hgetall(keys[3]),
      this.redis.hgetall(keys[5]),
      this.redis.hgetall(keys[6]),
      this.redis.lrange(keys[7], 0, -1),
      this.redis.hgetall(keys[8]),
    ]);

    const handsRaised: Record<string, number> = {};
    for (const [participantId, raisedAt] of Object.entries(hands)) {
      handsRaised[participantId] = Number(raisedAt);
    }

    const recordingRaw = moderation.recording;
    const session: MeetingLiveSession = {
      meetingId: meta.meetingId || meetingId,
      organizationId: meta.organizationId || '',
      startedAt: meta.startedAt || new Date().toISOString(),
      purgeAt: meta.purgeAt ? meta.purgeAt : null,
      ended: this.flag(meta.ended),
      waitingTickets: this.parseHashJson<MeetingWaitingTicket>(waiting),
      participants: this.parseHashJson<SessionParticipant>(participants),
      devices: this.parseHashJson<MeetingDeviceSession>(devices),
      handsRaised,
      chat: chatRaw.map((row) => this.parseJson<SessionChatMessage>(row, {} as SessionChatMessage)),
      hasLiveDoc: this.flag(meta.hasLiveDoc),
      hasWhiteboard: this.flag(meta.hasWhiteboard),
      whiteboardId: meta.whiteboardId ? meta.whiteboardId : null,
      liveDocEditors: this.parseJson<string[]>(meta.liveDocEditors, []),
      liveDocWriteRequests: this.parseJson<LiveDocWriteRequest[]>(
        meta.liveDocWriteRequests,
        [],
      ),
      whiteboardEditorId: meta.whiteboardEditorId
        ? meta.whiteboardEditorId
        : null,
      whiteboardWriteRequests: this.parseJson<WhiteboardWriteRequest[]>(
        meta.whiteboardWriteRequests,
        [],
      ),
      recording: recordingRaw
        ? this.parseJson<MeetingLiveSession['recording']>(recordingRaw, null)
        : null,
      moderation: {
        muteAllActive: this.flag(moderation.muteAllActive),
        allowParticipantsToUnmute: this.flag(
          moderation.allowParticipantsToUnmute,
          true,
        ),
        mutedByHost: this.parseJson<string[]>(moderation.mutedByHost, []),
      },
    };
    return this.normalize(session);
  }

  private memoryGet(meetingId: string): MeetingLiveSession | null {
    const mem = this.memoryFallback?.get(meetingId);
    return mem ? this.normalize(mem) : null;
  }

  private memorySet(meetingId: string, session: MeetingLiveSession): void {
    this.memoryFallback?.set(meetingId, session);
  }

  private memoryDelete(meetingId: string): void {
    this.memoryFallback?.delete(meetingId);
  }

  /** Non-production: keep going on the bounded cache. Production: surface Redis errors. */
  private onRedisFailure(err: unknown, message: string): void {
    this.logger.warn(`${message}: ${(err as Error).message}`);
    if (!this.memoryFallback) {
      throw err;
    }
  }

  async addWaitingTicket(
    meetingId: string,
    organizationId: string,
    ticket: MeetingWaitingTicket,
  ): Promise<MeetingWaitingTicket> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, HSET_WAITING_LUA, [
        this.defaultTtlSec(),
        ticket.ticketId,
        JSON.stringify(ticket),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis waiting ticket failed');
      const session = this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.waitingTickets[ticket.ticketId] = ticket;
      this.memorySet(meetingId, session);
    }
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
    const next = { ...existing, ...patch };
    try {
      await this.evalSession(meetingId, HSET_WAITING_LUA, [
        this.defaultTtlSec(),
        ticketId,
        JSON.stringify(next),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis waiting update failed');
      session.waitingTickets[ticketId] = next;
      this.memorySet(meetingId, session);
    }
    return next;
  }

  async redeemWaitingTicket(
    meetingId: string,
    ticketId: string,
    caller: string,
    windowMs = WAITING_TICKET_REPLAY_WINDOW_MS,
  ): Promise<{
    result: 'claimed' | 'replay' | 'taken' | 'missing' | 'invalid';
    ticket: MeetingWaitingTicket | null;
  }> {
    const now = Date.now();
    try {
      await this.migrateLegacy(meetingId);
      const encoded = (await this.evalSession(meetingId, REDEEM_WAITING_TICKET_LUA, [
        this.defaultTtlSec(),
        ticketId,
        caller,
        new Date(now).toISOString(),
        now,
        windowMs,
      ])) as [string, string?];
      const result = String(encoded?.[0] ?? 'missing') as
        | 'claimed'
        | 'replay'
        | 'taken'
        | 'missing'
        | 'invalid';
      const ticket = encoded?.[1]
        ? this.parseJson<MeetingWaitingTicket | null>(String(encoded[1]), null)
        : await this.getWaitingTicket(meetingId, ticketId);
      return { result, ticket };
    } catch (err) {
      this.onRedisFailure(err, 'Redis redeem waiting ticket failed');
    }
    const session = this.memoryGet(meetingId);
    const ticket = session?.waitingTickets[ticketId] ?? null;
    if (!ticket) return { result: 'missing', ticket: null };
    if (ticket.status === 'admitted') {
      ticket.status = 'redeemed';
      ticket.redeemedAt = new Date(now).toISOString();
      (ticket as MeetingWaitingTicket & { redeemedAtMs?: number }).redeemedAtMs =
        now;
      ticket.redeemCaller = caller;
      session!.waitingTickets[ticketId] = ticket;
      this.memorySet(meetingId, session!);
      return { result: 'claimed', ticket };
    }
    if (ticket.status === 'redeemed') {
      const redeemedMs =
        (ticket as MeetingWaitingTicket & { redeemedAtMs?: number }).redeemedAtMs ??
        (ticket.redeemedAt ? Date.parse(ticket.redeemedAt) : 0);
      if (
        ticket.redeemCaller === caller &&
        redeemedMs > 0 &&
        now - redeemedMs <= windowMs
      ) {
        return { result: 'replay', ticket };
      }
      return { result: 'taken', ticket };
    }
    return { result: 'invalid', ticket };
  }

  async get(meetingId: string): Promise<MeetingLiveSession | null> {
    try {
      await this.migrateLegacy(meetingId);
      const assembled = await this.assemble(meetingId);
      if (assembled) {
        this.memorySet(meetingId, assembled);
        return assembled;
      }
      // Redis is reachable and empty: never serve a leftover fallback copy.
      this.memoryDelete(meetingId);
      return null;
    } catch (err) {
      this.onRedisFailure(err, 'Redis get failed');
    }
    return this.memoryGet(meetingId);
  }

  async getOrCreate(
    meetingId: string,
    organizationId: string,
  ): Promise<MeetingLiveSession> {
    const existing = await this.get(meetingId);
    if (existing) return existing;
    const session = this.emptySession(meetingId, organizationId);
    try {
      await this.migrateLegacy(meetingId);
      await this.evalSession(meetingId, INIT_SESSION_LUA, [
        this.defaultTtlSec(),
        meetingId,
        organizationId,
        session.startedAt,
      ]);
      const assembled = await this.assemble(meetingId);
      if (assembled) {
        this.memorySet(meetingId, assembled);
        return assembled;
      }
      if (!this.memoryFallback) {
        throw new Error('Redis session init produced no session');
      }
    } catch (err) {
      this.onRedisFailure(err, 'Redis init failed');
    }
    this.memorySet(meetingId, session);
    return session;
  }

  async save(session: MeetingLiveSession, ttlSec?: number): Promise<void> {
    const ttl = ttlSec ?? this.defaultTtlSec();
    const normalized = this.normalize(session);
    this.memorySet(session.meetingId, normalized);
    try {
      await this.migrateLegacy(session.meetingId, ttl);
      await this.evalSession(session.meetingId, SAVE_SESSION_LUA, [
        ttl,
        JSON.stringify(normalized),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis set failed');
    }
  }

  async addParticipant(
    meetingId: string,
    organizationId: string,
    participant: SessionParticipant,
  ): Promise<MeetingLiveSession> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, ADD_PARTICIPANT_LUA, [
        this.defaultTtlSec(),
        participant.participantId,
        JSON.stringify(participant),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis add participant failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.participants[participant.participantId] = participant;
      session.ended = false;
      session.purgeAt = null;
      this.memorySet(meetingId, session);
      return session;
    }
    return (await this.get(meetingId)) ?? this.emptySession(meetingId, organizationId);
  }

  async removeParticipant(
    meetingId: string,
    participantIdOrIdentity: string,
  ): Promise<MeetingLiveSession | null> {
    const session = await this.get(meetingId);
    if (!session) return null;
    try {
      await this.evalSession(meetingId, REMOVE_PARTICIPANT_LUA, [
        this.defaultTtlSec(),
        participantIdOrIdentity,
      ]);
      return this.get(meetingId);
    } catch (err) {
      this.onRedisFailure(err, 'Redis remove participant failed');
    }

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
      this.memorySet(meetingId, session);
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
    await this.getOrCreate(meetingId, organizationId);
    try {
      const rows = (await this.evalSession(meetingId, APPEND_CHAT_LUA, [
        this.defaultTtlSec(),
        MEETING_CHAT_HISTORY_LIMIT,
        JSON.stringify(message),
      ])) as string[];
      return (rows ?? []).map((row) =>
        this.parseJson<SessionChatMessage>(row, {} as SessionChatMessage),
      );
    } catch (err) {
      this.onRedisFailure(err, 'Redis chat append failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.chat.push(message);
      if (session.chat.length > MEETING_CHAT_HISTORY_LIMIT) {
        session.chat = session.chat.slice(-MEETING_CHAT_HISTORY_LIMIT);
      }
      this.memorySet(meetingId, session);
      return session.chat;
    }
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
    try {
      const raw = (await this.evalSession(meetingId, SET_HAND_LUA, [
        this.defaultTtlSec(),
        participantId,
        raised ? '1' : '0',
      ])) as string[];
      const handsRaised: Record<string, number> = {};
      for (let i = 0; i < (raw?.length ?? 0); i += 2) {
        handsRaised[raw[i]] = Number(raw[i + 1]);
      }
      return handsRaised;
    } catch (err) {
      this.onRedisFailure(err, 'Redis hand update failed');
      if (raised) {
        const next =
          Math.max(0, ...Object.values(session.handsRaised).map(Number)) + 1;
        session.handsRaised[participantId] = next;
      } else {
        delete session.handsRaised[participantId];
      }
      this.memorySet(meetingId, session);
      return session.handsRaised;
    }
  }

  async listHandsRaised(meetingId: string): Promise<Record<string, number>> {
    const session = await this.get(meetingId);
    return session?.handsRaised ?? {};
  }

  async clearHands(meetingId: string): Promise<Record<string, number>> {
    const session = await this.get(meetingId);
    if (!session) return {};
    try {
      await this.evalSession(meetingId, CLEAR_HANDS_LUA, [this.defaultTtlSec()]);
      return {};
    } catch (err) {
      this.onRedisFailure(err, 'Redis hand clear failed');
      session.handsRaised = {};
      this.memorySet(meetingId, session);
      return {};
    }
  }

  async markEnded(meetingId: string): Promise<MeetingLiveSession | null> {
    const session = await this.get(meetingId);
    if (!session) return null;
    const purgeAt = new Date(
      Date.now() + MEETING_SESSION_GRACE_MINUTES * 60_000,
    );
    const ttlSec = MEETING_SESSION_GRACE_MINUTES * 60 + 60;
    try {
      await this.evalSession(meetingId, PATCH_META_LUA, [
        ttlSec,
        'ended',
        '1',
        'purgeAt',
        purgeAt.toISOString(),
      ]);
      return this.get(meetingId);
    } catch (err) {
      this.onRedisFailure(err, 'Redis mark ended failed');
      session.ended = true;
      session.purgeAt = purgeAt.toISOString();
      this.memorySet(meetingId, session);
      return session;
    }
  }

  async setWhiteboard(
    meetingId: string,
    organizationId: string,
    whiteboardId: string,
  ): Promise<void> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, PATCH_META_LUA, [
        this.defaultTtlSec(),
        'hasWhiteboard',
        '1',
        'whiteboardId',
        whiteboardId,
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis whiteboard flag failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.hasWhiteboard = true;
      session.whiteboardId = whiteboardId;
      this.memorySet(meetingId, session);
    }
  }

  async patchWhiteboardPermissions(
    meetingId: string,
    organizationId: string,
    patch: {
      whiteboardEditorId: string | null;
      whiteboardWriteRequests: WhiteboardWriteRequest[];
    },
  ): Promise<void> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, PATCH_META_LUA, [
        this.defaultTtlSec(),
        'whiteboardEditorId',
        patch.whiteboardEditorId ?? '',
        'whiteboardWriteRequests',
        JSON.stringify(patch.whiteboardWriteRequests),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis whiteboard permission patch failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.whiteboardEditorId = patch.whiteboardEditorId;
      session.whiteboardWriteRequests = patch.whiteboardWriteRequests;
      this.memorySet(meetingId, session);
    }
  }

  async patchLiveDocPermissions(
    meetingId: string,
    organizationId: string,
    patch: {
      liveDocEditors: string[];
      liveDocWriteRequests: LiveDocWriteRequest[];
    },
  ): Promise<void> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, PATCH_META_LUA, [
        this.defaultTtlSec(),
        'liveDocEditors',
        JSON.stringify(patch.liveDocEditors),
        'liveDocWriteRequests',
        JSON.stringify(patch.liveDocWriteRequests),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis live-doc permission patch failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.liveDocEditors = patch.liveDocEditors;
      session.liveDocWriteRequests = patch.liveDocWriteRequests;
      this.memorySet(meetingId, session);
    }
  }

  async setHasLiveDoc(
    meetingId: string,
    organizationId: string,
    hasLiveDoc: boolean,
  ): Promise<void> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, PATCH_META_LUA, [
        this.defaultTtlSec(),
        'hasLiveDoc',
        hasLiveDoc ? '1' : '0',
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis live-doc flag failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.hasLiveDoc = hasLiveDoc;
      this.memorySet(meetingId, session);
    }
  }

  async setRecordingState(
    meetingId: string,
    organizationId: string,
    recording: MeetingLiveSession['recording'],
  ): Promise<void> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, PATCH_MODERATION_LUA, [
        this.defaultTtlSec(),
        'recording',
        recording ? JSON.stringify(recording) : '',
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis recording state failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.recording = recording;
      this.memorySet(meetingId, session);
    }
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
    const next = {
      ...session.moderation,
      ...moderation,
      mutedByHost:
        moderation.mutedByHost ?? session.moderation.mutedByHost ?? [],
    };
    try {
      await this.evalSession(meetingId, PATCH_MODERATION_LUA, [
        this.defaultTtlSec(),
        'muteAllActive',
        next.muteAllActive ? '1' : '0',
        'allowParticipantsToUnmute',
        next.allowParticipantsToUnmute ? '1' : '0',
        'mutedByHost',
        JSON.stringify(next.mutedByHost),
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis moderation update failed');
      session.moderation = next;
      this.memorySet(meetingId, session);
    }
    return next;
  }

  async purge(meetingId: string): Promise<void> {
    this.memoryDelete(meetingId);
    try {
      await this.redis.delMany(this.sessionKeys(meetingId));
    } catch (err) {
      this.onRedisFailure(err, 'Redis del failed');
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

  /** Active device sessions for a user. Stale prune is reconciled with LiveKit in MeetingService. */
  async getDevicesForUser(
    meetingId: string,
    userId: string,
    _opts?: { pruneStale?: boolean },
  ): Promise<MeetingDeviceSession[]> {
    const session = await this.get(meetingId);
    if (!session || session.ended) return [];
    return Object.values(session.devices).filter((d) => d.userId === userId);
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
    try {
      await this.migrateLegacy(meetingId);
      const keys = this.sessionKeys(meetingId);
      const sessionId = await this.redis.hget(keys[4], identity);
      if (sessionId) {
        const raw = await this.redis.hget(keys[3], sessionId);
        if (raw) return this.parseJson<MeetingDeviceSession | null>(raw, null);
      }
    } catch (err) {
      this.onRedisFailure(err, 'Redis identity lookup failed');
    }
    const session = await this.get(meetingId);
    if (!session) return null;
    return (
      Object.values(session.devices).find((d) => d.identity === identity) ??
      null
    );
  }

  async bindDeviceLivekitSid(
    meetingId: string,
    sessionId: string,
    livekitSid: string,
  ): Promise<MeetingDeviceSession | null> {
    const device = await this.getDeviceBySessionId(meetingId, sessionId);
    if (!device) return null;
    device.livekitSid = livekitSid;
    const session = await this.get(meetingId);
    if (!session) return null;
    await this.upsertDeviceSession(meetingId, session.organizationId, device);
    return device;
  }

  async upsertDeviceSession(
    meetingId: string,
    organizationId: string,
    device: MeetingDeviceSession,
  ): Promise<MeetingLiveSession> {
    await this.getOrCreate(meetingId, organizationId);
    try {
      await this.evalSession(meetingId, UPSERT_DEVICE_LUA, [
        this.defaultTtlSec(),
        device.sessionId,
        JSON.stringify(device),
        device.identity ?? '',
      ]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis upsert device failed');
      const session =
        this.memoryGet(meetingId) ?? this.emptySession(meetingId, organizationId);
      session.devices[device.sessionId] = device;
      session.ended = false;
      session.purgeAt = null;
      this.memorySet(meetingId, session);
      return session;
    }
    return (await this.get(meetingId)) ?? this.emptySession(meetingId, organizationId);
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
    try {
      const result = (await this.evalSession(meetingId, REMOVE_DEVICE_LUA, [
        this.defaultTtlSec(),
        sessionId,
      ])) as [string | null, number];
      const removed =
        result?.[0]
          ? this.parseJson<MeetingDeviceSession | null>(String(result[0]), null)
          : null;
      const remainingForUser = Number(result?.[1] ?? 0);
      return {
        session: await this.get(meetingId),
        removed,
        remainingForUser,
      };
    } catch (err) {
      this.onRedisFailure(err, 'Redis remove device failed');
    }
    const removed = session.devices[sessionId] ?? null;
    if (removed) {
      delete session.devices[sessionId];
      this.memorySet(meetingId, session);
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
    try {
      const rows = (await this.evalSession(
        meetingId,
        REMOVE_DEVICES_FOR_USER_LUA,
        [this.defaultTtlSec(), userId, exceptSessionId ?? ''],
      )) as string[];
      return (rows ?? []).map((row) =>
        this.parseJson<MeetingDeviceSession>(row, {} as MeetingDeviceSession),
      );
    } catch (err) {
      this.onRedisFailure(err, 'Redis remove user devices failed');
    }
    const removed: MeetingDeviceSession[] = [];
    for (const [id, d] of Object.entries(session.devices)) {
      if (d.userId === userId && id !== exceptSessionId) {
        removed.push(d);
        delete session.devices[id];
      }
    }
    if (removed.length) this.memorySet(meetingId, session);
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
    try {
      await this.migrateLegacy(meetingId);
      const encoded = await this.evalSession(meetingId, TOUCH_DEVICE_LUA, [
        this.defaultTtlSec(),
        sessionId,
        new Date().toISOString(),
        patch ? JSON.stringify(patch) : '',
      ]);
      if (!encoded) return null;
      return this.parseJson<MeetingDeviceSession | null>(String(encoded), null);
    } catch (err) {
      this.onRedisFailure(err, 'Redis touch device failed');
    }
    const session = this.memoryGet(meetingId);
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
    this.memorySet(meetingId, session);
    return device;
  }

  /**
   * Drop stale device rows only when the identity is absent from LiveKit.
   * Returns the device records that were actually removed.
   */
  async pruneStaleDevices(
    meetingId: string,
    liveIdentities: Iterable<string>,
  ): Promise<MeetingDeviceSession[]> {
    const live = liveIdentities instanceof Set
      ? liveIdentities
      : new Set(liveIdentities);
    const now = Date.now();
    const staleAndAbsent = (device: MeetingDeviceSession | null): boolean => {
      const last = device ? new Date(device.lastSeenAt).getTime() : NaN;
      const stale = !Number.isFinite(last) || now - last > DEVICE_SESSION_STALE_MS;
      if (!stale) return false;
      return !device?.identity || !live.has(device.identity);
    };

    try {
      await this.migrateLegacy(meetingId);
      const keys = this.sessionKeys(meetingId);
      const devices = await this.redis.hgetall(keys[3]);
      const args: Array<string | number> = [this.defaultTtlSec()];
      const candidates: MeetingDeviceSession[] = [];
      for (const [sessionId, raw] of Object.entries(devices)) {
        const device = this.parseJson<MeetingDeviceSession | null>(raw, null);
        if (!staleAndAbsent(device)) continue;
        args.push(sessionId, device?.lastSeenAt ?? '');
        if (device) candidates.push(device);
      }
      if (args.length === 1) return [];
      await this.evalSession(meetingId, PRUNE_STALE_DEVICES_LUA, args);
      const remaining = await this.redis.hgetall(keys[3]);
      return candidates.filter((d) => !remaining[d.sessionId]);
    } catch (err) {
      this.onRedisFailure(err, 'Redis prune devices failed');
    }
    const session = this.memoryGet(meetingId);
    if (!session) return [];
    const pruned: MeetingDeviceSession[] = [];
    for (const [id, d] of Object.entries(session.devices)) {
      if (!staleAndAbsent(d)) continue;
      pruned.push(d);
      delete session.devices[id];
    }
    if (pruned.length) this.memorySet(meetingId, session);
    return pruned;
  }

  /** Unique people with at least one active device (or fallback participant seats). */
  async activePeopleCount(meetingId: string): Promise<number> {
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

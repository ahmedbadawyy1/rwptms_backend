import {
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from 'crypto';
import {
  MEETING_CONTROL_ORIGIN_SERVER,
  MEETING_CONTROL_PACKET_VERSION,
  MEETING_CONTROL_TOPIC,
  meetingControlSeqRedisKey,
  type MeetingControlTopic,
} from '../contracts/meeting-control.contract';

export function httpOriginFromWsUrl(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    if (u.protocol === 'wss:') u.protocol = 'https:';
    else if (u.protocol === 'ws:') u.protocol = 'http:';
    return u.origin;
  } catch {
    return wsUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  }
}

export interface LivekitConfig {
  apiKey: string;
  apiSecret: string;
  wsUrl: string;
  httpUrl: string;
}

export interface LivekitTokenOptions {
  roomName: string;
  identity: string;
  name: string;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  /** Track sources as protocol enum numbers or JWT string names (camera, microphone, …). */
  canPublishSources?: Array<string | number>;
  /** Opaque JSON metadata string attached to the AccessToken. */
  metadata?: string;
  roomAdmin?: boolean;
  /** Access token lifetime in seconds. Defaults to LIVEKIT_TOKEN_TTL or 6h. */
  ttl?: number | string;
}

export const DEFAULT_LIVEKIT_TOKEN_TTL = '6h';

/** Parse LIVEKIT_TOKEN_TTL (`6h`, `30m`, `21600`) into seconds. */
export function resolveLivekitTokenTtlSeconds(
  raw?: string | number | null,
): number {
  const value = String(
    raw ?? process.env.LIVEKIT_TOKEN_TTL ?? DEFAULT_LIVEKIT_TOKEN_TTL,
  ).trim();
  if (!value) return 6 * 60 * 60;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return seconds > 0 ? seconds : 6 * 60 * 60;
  }
  const match = /^(\d+)\s*([smhd])$/i.exec(value);
  if (!match) return 6 * 60 * 60;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
  };
  return amount * (multipliers[unit] ?? 3600);
}

export function livekitTokenExpiresAtIso(
  ttlSeconds: number,
  now = Date.now(),
): string {
  return new Date(now + ttlSeconds * 1000).toISOString();
}

function normalizeCanPublishSources(
  sources: Array<string | number>,
): number[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TrackSource } = require('livekit-server-sdk') as {
    TrackSource: {
      CAMERA: number;
      MICROPHONE: number;
      SCREEN_SHARE: number;
      SCREEN_SHARE_AUDIO: number;
    };
  };
  const byName: Record<string, number> = {
    camera: TrackSource.CAMERA,
    microphone: TrackSource.MICROPHONE,
    screen_share: TrackSource.SCREEN_SHARE,
    screen_share_audio: TrackSource.SCREEN_SHARE_AUDIO,
    CAMERA: TrackSource.CAMERA,
    MICROPHONE: TrackSource.MICROPHONE,
    SCREEN_SHARE: TrackSource.SCREEN_SHARE,
    SCREEN_SHARE_AUDIO: TrackSource.SCREEN_SHARE_AUDIO,
  };
  return sources.map((source) => {
    if (typeof source === 'number' && Number.isFinite(source)) {
      return source;
    }
    const key = String(source);
    const mapped = byName[key] ?? byName[key.toLowerCase()];
    if (mapped == null) {
      throw new Error(`Unsupported LiveKit track source: ${key}`);
    }
    return mapped;
  });
}

export async function generateLivekitToken(
  config: LivekitConfig,
  options: LivekitTokenOptions,
): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AccessToken } = require('livekit-server-sdk') as {
    AccessToken: new (
      apiKey: string,
      apiSecret: string,
      opts: {
        identity: string;
        name: string;
        metadata?: string;
        ttl?: number | string;
      },
    ) => {
      addGrant: (grant: Record<string, unknown>) => void;
      toJwt: () => Promise<string>;
    };
  };

  const ttlSeconds = resolveLivekitTokenTtlSeconds(options.ttl);
  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity: options.identity,
    name: options.name,
    ttl: ttlSeconds,
    ...(options.metadata ? { metadata: options.metadata } : {}),
  });

  const canPublishSources = options.canPublishSources?.length
    ? normalizeCanPublishSources(options.canPublishSources)
    : undefined;

  at.addGrant({
    room: options.roomName,
    roomJoin: true,
    canPublish: options.canPublish ?? true,
    canSubscribe: options.canSubscribe ?? true,
    canPublishData: options.canPublishData ?? true,
    ...(canPublishSources ? { canPublishSources } : {}),
    ...(options.roomAdmin ? { roomAdmin: true } : {}),
  });

  return at.toJwt();
}

export async function ensureLivekitRoom(
  config: LivekitConfig,
  roomName: string,
  maxParticipants = 200,
): Promise<void> {
  try {
    const client = createRoomClient(config);
    await client.createRoom({
      name: roomName,
      emptyTimeout: 600,
      departureTimeout: 60,
      maxParticipants,
    });
  } catch (err) {
    const msg = (err as Error)?.message ?? String(err);
    if (/already exists|already exist|duplicate|409|exists/i.test(msg)) {
      return;
    }
    const cause = (err as { cause?: { code?: string; message?: string } })
      ?.cause;
    const causeMsg = cause?.message ?? '';
    const code = cause?.code ?? '';
    if (
      code === 'ECONNREFUSED' ||
      /ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET/i.test(
        `${msg} ${causeMsg}`,
      )
    ) {
      const unavailable = new Error(
        'LiveKit is unavailable. Start it with: docker compose up -d livekit',
      );
      (unavailable as Error & { code?: string }).code = 'SERVICE_UNAVAILABLE';
      throw unavailable;
    }
    throw err;
  }
}

export async function livekitRoomExists(
  config: LivekitConfig,
  roomName: string,
): Promise<boolean> {
  try {
    const client = createRoomClient(config);
    const rooms = await client.listRooms([roomName]);
    return rooms.some((room) => room?.name === roomName);
  } catch (err) {
    const msg = (err as Error)?.message ?? String(err);
    const cause = (err as { cause?: { code?: string; message?: string } })
      ?.cause;
    const causeMsg = cause?.message ?? '';
    const code = cause?.code ?? '';
    if (
      code === 'ECONNREFUSED' ||
      /ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET/i.test(
        `${msg} ${causeMsg}`,
      )
    ) {
      const unavailable = new Error(
        'LiveKit is unavailable. Start it with: docker compose up -d livekit',
      );
      (unavailable as Error & { code?: string }).code = 'SERVICE_UNAVAILABLE';
      throw unavailable;
    }
    if (/not found|does not exist|no room/i.test(`${msg} ${causeMsg}`)) {
      return false;
    }
    throw err;
  }
}

export async function deleteLivekitRoom(
  config: LivekitConfig,
  roomName: string,
): Promise<void> {
  try {
    const client = createRoomClient(config);
    await client.deleteRoom(roomName);
  } catch {
    // non-fatal
  }
}

export function generateJoinToken(): string {
  return randomBytes(24).toString('base64url');
}

const PASSCODE_SCRYPT_N = 16384;
const PASSCODE_SCRYPT_R = 8;
const PASSCODE_SCRYPT_P = 1;
const PASSCODE_SCRYPT_KEYLEN = 32;
const PASSCODE_HASH_VERSION = 'scrypt';

function timingSafeEqualBytes(left: Buffer, right: Buffer): boolean {
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

function legacyPasscodeHash(passcode: string): string {
  return createHash('sha256').update(passcode).digest('hex');
}

function deriveScrypt(passcode: string, salt: Buffer, keylen: number): Buffer {
  return scryptSync(passcode, salt, keylen, {
    N: PASSCODE_SCRYPT_N,
    r: PASSCODE_SCRYPT_R,
    p: PASSCODE_SCRYPT_P,
  });
}

/** Product passcodes stay 6 digits without leading zeros (100000–999998). */
export function generatePasscode(): string {
  return String(randomInt(100000, 999999));
}

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16);
  const derived = deriveScrypt(passcode, salt, PASSCODE_SCRYPT_KEYLEN);
  return [
    PASSCODE_HASH_VERSION,
    String(PASSCODE_SCRYPT_N),
    String(PASSCODE_SCRYPT_R),
    String(PASSCODE_SCRYPT_P),
    salt.toString('hex'),
    derived.toString('hex'),
  ].join('$');
}

export function passcodeNeedsRehash(hash: string | null): boolean {
  return Boolean(hash) && !hash!.startsWith(`${PASSCODE_HASH_VERSION}$`);
}

export function verifyPasscode(passcode: string, hash: string | null): boolean {
  if (!hash) return false;
  if (hash.startsWith(`${PASSCODE_HASH_VERSION}$`)) {
    const parts = hash.split('$');
    if (parts.length !== 6) return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4] ?? '', 'hex');
    const expected = Buffer.from(parts[5] ?? '', 'hex');
    if (
      !Number.isFinite(n) ||
      !Number.isFinite(r) ||
      !Number.isFinite(p) ||
      salt.length === 0 ||
      expected.length === 0
    ) {
      return false;
    }
    const actual = scryptSync(passcode, salt, expected.length, { N: n, r, p });
    return timingSafeEqualBytes(actual, expected);
  }
  const actual = Buffer.from(legacyPasscodeHash(passcode), 'utf8');
  const expected = Buffer.from(hash, 'utf8');
  return timingSafeEqualBytes(actual, expected);
}

export const LIVEKIT_DEV_KEY = 'devkey';
export const LIVEKIT_DEV_SECRET = 'devkey_secret_change_me';

function assertProductionLivekitCredential(
  name: 'LIVEKIT_API_KEY' | 'LIVEKIT_API_SECRET',
  value: string,
  devDefault: string,
): void {
  if (!value) {
    throw new Error(`${name} is required in production`);
  }
  if (value === devDefault) {
    throw new Error(`${name} must not use the development default in production`);
  }
}

export function pickLivekitConfigFromEnv(env: {
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
  LIVEKIT_WS_URL?: string;
  LIVEKIT_HTTP_URL?: string;
  NODE_ENV?: string;
}): LivekitConfig {
  const nodeEnv = env.NODE_ENV ?? process.env.NODE_ENV;
  const rawKey = env.LIVEKIT_API_KEY?.trim() ?? '';
  const rawSecret = env.LIVEKIT_API_SECRET?.trim() ?? '';

  if (nodeEnv === 'production') {
    assertProductionLivekitCredential(
      'LIVEKIT_API_KEY',
      rawKey,
      LIVEKIT_DEV_KEY,
    );
    assertProductionLivekitCredential(
      'LIVEKIT_API_SECRET',
      rawSecret,
      LIVEKIT_DEV_SECRET,
    );
  }

  const apiKey = rawKey || LIVEKIT_DEV_KEY;
  const apiSecret = rawSecret || LIVEKIT_DEV_SECRET;
  const wsUrl = env.LIVEKIT_WS_URL?.trim() || 'ws://localhost:7880';
  const httpUrl =
    env.LIVEKIT_HTTP_URL?.trim() || httpOriginFromWsUrl(wsUrl);
  return { apiKey, apiSecret, wsUrl, httpUrl };
}

type LivekitRoomServiceClient = {
  createRoom: (opts: {
    name: string;
    emptyTimeout?: number;
    departureTimeout?: number;
    maxParticipants?: number;
  }) => Promise<unknown>;
  listRooms: (
    names?: string[],
  ) => Promise<Array<{ name?: string; metadata?: string }>>;
  deleteRoom: (name: string) => Promise<void>;
  listParticipants: (room: string) => Promise<unknown[]>;
  mutePublishedTrack: (
    room: string,
    identity: string,
    trackSid: string,
    muted: boolean,
  ) => Promise<unknown>;
  updateParticipant: (
    room: string,
    identity: string,
    options: {
      metadata?: string;
      name?: string;
      permission?: Record<string, unknown>;
    },
  ) => Promise<unknown>;
  sendData: (
    room: string,
    data: Uint8Array,
    kind: number,
    options: {
      destinationIdentities?: string[];
      topic?: string;
    },
  ) => Promise<void>;
  updateRoomMetadata: (room: string, metadata: string) => Promise<unknown>;
  removeParticipant: (room: string, identity: string) => Promise<void>;
};

const roomServiceClients = new Map<string, LivekitRoomServiceClient>();

function roomServiceClientKey(config: LivekitConfig): string {
  return `${config.httpUrl}|${config.apiKey}`;
}

function createRoomClient(config: LivekitConfig): LivekitRoomServiceClient {
  const key = roomServiceClientKey(config);
  const cached = roomServiceClients.get(key);
  if (cached) return cached;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { RoomServiceClient } = require('livekit-server-sdk') as {
    RoomServiceClient: new (
      host: string,
      secretKey: string,
      secret: string,
    ) => LivekitRoomServiceClient;
  };
  const client = new RoomServiceClient(
    config.httpUrl,
    config.apiKey,
    config.apiSecret,
  );
  roomServiceClients.set(key, client);
  return client;
}

export async function listLivekitParticipants(
  config: LivekitConfig,
  roomName: string,
): Promise<Array<Record<string, unknown>>> {
  const client = createRoomClient(config);
  return (await client.listParticipants(roomName)) as Array<
    Record<string, unknown>
  >;
}

export async function muteLivekitPublishedTrack(
  config: LivekitConfig,
  roomName: string,
  identity: string,
  trackSid: string,
  muted: boolean,
): Promise<void> {
  const client = createRoomClient(config);
  await client.mutePublishedTrack(roomName, identity, trackSid, muted);
}

export async function updateLivekitParticipantPermissions(
  config: LivekitConfig,
  roomName: string,
  identity: string,
  allowMicrophone: boolean,
  canPublishSources?: Array<string | number>,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TrackSource } = require('livekit-server-sdk') as {
    TrackSource: {
      CAMERA: number;
      MICROPHONE: number;
      SCREEN_SHARE: number;
      SCREEN_SHARE_AUDIO: number;
    };
  };
  const sources = canPublishSources?.length
    ? normalizeCanPublishSources(canPublishSources)
    : allowMicrophone
      ? [
          TrackSource.CAMERA,
          TrackSource.MICROPHONE,
          TrackSource.SCREEN_SHARE,
          TrackSource.SCREEN_SHARE_AUDIO,
        ]
      : [
          TrackSource.CAMERA,
          TrackSource.SCREEN_SHARE,
          TrackSource.SCREEN_SHARE_AUDIO,
        ];

  const client = createRoomClient(config);
  await client.updateParticipant(roomName, identity, {
    permission: {
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources: sources,
    },
  });
}

export async function mergeLivekitRoomMetadata(
  config: LivekitConfig,
  roomName: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const client = createRoomClient(config);
  let current: Record<string, unknown> = {};
  try {
    const rooms = await client.listRooms([roomName]);
    const raw = rooms[0]?.metadata;
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    }
  } catch {
    current = {};
  }
  await client.updateRoomMetadata(
    roomName,
    JSON.stringify({ ...current, ...patch }),
  );
}

export async function updateLivekitParticipantGrant(
  config: LivekitConfig,
  roomName: string,
  identity: string,
  opts: {
    metadata?: string;
    roomAdmin?: boolean;
    canPublishSources?: Array<string | number>;
    canPublish?: boolean;
  },
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TrackSource } = require('livekit-server-sdk') as {
    TrackSource: {
      CAMERA: number;
      MICROPHONE: number;
      SCREEN_SHARE: number;
      SCREEN_SHARE_AUDIO: number;
    };
  };
  const canPublishSources = opts.canPublishSources?.length
    ? normalizeCanPublishSources(opts.canPublishSources)
    : [
        TrackSource.CAMERA,
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ];
  const client = createRoomClient(config);
  await client.updateParticipant(roomName, identity, {
    ...(opts.metadata ? { metadata: opts.metadata } : {}),
    permission: {
      canPublish: opts.canPublish ?? true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources,
      roomAdmin: opts.roomAdmin ?? false,
    },
  });
}

export async function updateLivekitParticipantMetadata(
  config: LivekitConfig,
  roomName: string,
  identity: string,
  metadata: string,
): Promise<void> {
  const client = createRoomClient(config);
  await client.updateParticipant(roomName, identity, { metadata });
}

type ControlSeqRedis = {
  incr: (key: string) => Promise<number>;
  expire?: (key: string, seconds: number) => Promise<unknown>;
  eval?: (
    script: string,
    numKeys: number,
    ...args: Array<string | number>
  ) => Promise<unknown>;
  del?: (key: string) => Promise<unknown>;
  connect?: () => Promise<unknown>;
  disconnect?: () => void;
  status?: string;
};

const CONTROL_SEQ_TTL_SEC = (4 * 60 + 10) * 60;
const CONTROL_SEQ_LUA = `
local last = tonumber(ARGV[1]) or 0
local ttl = tonumber(ARGV[2])
local n = redis.call('INCR', KEYS[1])
if n <= last then
  n = last + 1
  redis.call('SET', KEYS[1], n)
end
if ttl and ttl > 0 then
  redis.call('EXPIRE', KEYS[1], ttl)
end
return n
`;

let controlSeqRedis: ControlSeqRedis | undefined;
const lastControlSeqByMeeting = new Map<string, number>();

function resolveMeetingControlId(
  roomName: string,
  payload: Record<string, unknown>,
): string {
  if (typeof payload.meetingId === 'string' && payload.meetingId.trim()) {
    return payload.meetingId.trim();
  }
  return roomName;
}

async function getControlSeqRedis(): Promise<ControlSeqRedis | null> {
  if (controlSeqRedis) {
    return controlSeqRedis;
  }
  const url = process.env.REDIS_URL?.trim() || 'redis://localhost:6379';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Redis = require('ioredis') as new (
      redisUrl: string,
      opts: Record<string, unknown>,
    ) => ControlSeqRedis;
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      connectTimeout: 500,
      lazyConnect: true,
      enableOfflineQueue: false,
    });
    if (client.status !== 'ready' && client.connect) {
      await client.connect();
    }
    controlSeqRedis = client;
    return client;
  } catch {
    controlSeqRedis = undefined;
    return null;
  }
}

function rememberControlSeq(meetingId: string, seq: number): number {
  const previous = lastControlSeqByMeeting.get(meetingId) ?? 0;
  const next = seq > previous ? seq : previous + 1;
  lastControlSeqByMeeting.set(meetingId, next);
  return next;
}

async function nextMeetingControlSeq(meetingId: string): Promise<number> {
  const last = lastControlSeqByMeeting.get(meetingId) ?? 0;
  const key = meetingControlSeqRedisKey(meetingId);
  try {
    const redis = await getControlSeqRedis();
    if (redis?.eval) {
      const raw = await redis.eval(
        CONTROL_SEQ_LUA,
        1,
        key,
        last,
        CONTROL_SEQ_TTL_SEC,
      );
      const seq = typeof raw === 'number' ? raw : Number(raw);
      if (Number.isFinite(seq)) return rememberControlSeq(meetingId, seq);
    } else if (redis) {
      const incremented = await redis.incr(key);
      await redis.expire?.(key, CONTROL_SEQ_TTL_SEC);
      if (typeof incremented === 'number' && Number.isFinite(incremented)) {
        return rememberControlSeq(meetingId, incremented);
      }
    }
  } catch {
    try {
      controlSeqRedis?.disconnect?.();
    } catch {
      /* ignore */
    }
    controlSeqRedis = undefined;
  }
  return rememberControlSeq(meetingId, last + 1);
}

export async function clearMeetingControlSeq(meetingId: string): Promise<void> {
  lastControlSeqByMeeting.delete(meetingId);
  try {
    const redis = await getControlSeqRedis();
    await redis?.del?.(meetingControlSeqRedisKey(meetingId));
  } catch {
    /* ignore */
  }
}

function stampServerControlPacket(
  payload: Record<string, unknown>,
  meetingId: string,
  seq: number,
  tsIso: string,
  tsMs: number,
): Record<string, unknown> {
  const stamped: Record<string, unknown> = { ...payload };
  if (stamped.v === undefined) stamped.v = MEETING_CONTROL_PACKET_VERSION;
  if (stamped.origin === undefined) stamped.origin = MEETING_CONTROL_ORIGIN_SERVER;
  if (stamped.meetingId === undefined) stamped.meetingId = meetingId;
  if (stamped.seq === undefined) stamped.seq = seq;
  if (stamped.ts === undefined) stamped.ts = tsIso;
  if (stamped.tsMs === undefined) stamped.tsMs = tsMs;
  return stamped;
}

export async function sendLivekitRoomData(
  config: LivekitConfig,
  roomName: string,
  payload: Record<string, unknown>,
  topic: MeetingControlTopic | string = MEETING_CONTROL_TOPIC,
  destinationIdentities?: string[],
): Promise<void> {
  const meetingId = resolveMeetingControlId(roomName, payload);
  const tsMs = Date.now();
  const tsIso = new Date(tsMs).toISOString();
  const seq =
    typeof payload.seq === 'number' && Number.isFinite(payload.seq)
      ? payload.seq
      : await nextMeetingControlSeq(meetingId);
  const stamped = stampServerControlPacket(payload, meetingId, seq, tsIso, tsMs);
  const client = createRoomClient(config);
  const data = new TextEncoder().encode(JSON.stringify(stamped));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DataPacket_Kind } = require('livekit-server-sdk') as {
    DataPacket_Kind: { RELIABLE: number; LOSSY: number };
  };
  await client.sendData(roomName, data, DataPacket_Kind.RELIABLE, {
    topic,
    destinationIdentities,
  });
}

export async function removeLivekitParticipant(
  config: LivekitConfig,
  roomName: string,
  identity: string,
): Promise<void> {
  try {
    const client = createRoomClient(config);
    await client.removeParticipant(roomName, identity);
  } catch {
    // non-fatal — participant may already be gone
  }
}

import { createHash, randomBytes, randomInt } from 'crypto';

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
      opts: { identity: string; name: string; metadata?: string },
    ) => {
      addGrant: (grant: Record<string, unknown>) => void;
      toJwt: () => Promise<string>;
    };
  };

  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity: options.identity,
    name: options.name,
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
  });

  return at.toJwt();
}

export async function ensureLivekitRoom(
  config: LivekitConfig,
  roomName: string,
  maxParticipants = 200,
): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { RoomServiceClient } = require('livekit-server-sdk') as {
      RoomServiceClient: new (
        host: string,
        key: string,
        secret: string,
      ) => {
        createRoom: (opts: {
          name: string;
          emptyTimeout?: number;
          departureTimeout?: number;
          maxParticipants?: number;
        }) => Promise<unknown>;
      };
    };
    const client = new RoomServiceClient(
      config.httpUrl,
      config.apiKey,
      config.apiSecret,
    );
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

export async function deleteLivekitRoom(
  config: LivekitConfig,
  roomName: string,
): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { RoomServiceClient } = require('livekit-server-sdk') as {
      RoomServiceClient: new (host: string, key: string, secret: string) => {
        deleteRoom: (name: string) => Promise<void>;
      };
    };
    const client = new RoomServiceClient(
      config.httpUrl,
      config.apiKey,
      config.apiSecret,
    );
    await client.deleteRoom(roomName);
  } catch {
    // non-fatal
  }
}

export function generateJoinToken(): string {
  return randomBytes(24).toString('base64url');
}

export function generatePasscode(): string {
  return String(randomInt(100000, 999999));
}

export function hashPasscode(passcode: string): string {
  return createHash('sha256').update(passcode).digest('hex');
}

export function verifyPasscode(passcode: string, hash: string | null): boolean {
  if (!hash) return false;
  return hashPasscode(passcode) === hash;
}

export const LIVEKIT_DEV_KEY = 'devkey';
export const LIVEKIT_DEV_SECRET = 'devkey_secret_change_me';

export function pickLivekitConfigFromEnv(env: {
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
  LIVEKIT_WS_URL?: string;
  LIVEKIT_HTTP_URL?: string;
  NODE_ENV?: string;
}): LivekitConfig {
  const apiKey = (env.LIVEKIT_API_KEY?.trim() || LIVEKIT_DEV_KEY);
  const apiSecret = (env.LIVEKIT_API_SECRET?.trim() || LIVEKIT_DEV_SECRET);
  const wsUrl = env.LIVEKIT_WS_URL?.trim() || 'ws://localhost:7880';
  const httpUrl =
    env.LIVEKIT_HTTP_URL?.trim() || httpOriginFromWsUrl(wsUrl);
  return { apiKey, apiSecret, wsUrl, httpUrl };
}

function createRoomClient(config: LivekitConfig) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { RoomServiceClient } = require('livekit-server-sdk') as {
    RoomServiceClient: new (
      host: string,
      key: string,
      secret: string,
    ) => {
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
    };
  };
  return new RoomServiceClient(
    config.httpUrl,
    config.apiKey,
    config.apiSecret,
  );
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
  const canPublishSources = allowMicrophone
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
      canPublishSources,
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

export async function sendLivekitRoomData(
  config: LivekitConfig,
  roomName: string,
  payload: Record<string, unknown>,
  topic = 'meeting.control',
  destinationIdentities?: string[],
): Promise<void> {
  const client = createRoomClient(config);
  const data = new TextEncoder().encode(JSON.stringify(payload));
  await client.sendData(roomName, data, 1, {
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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { RoomServiceClient } = require('livekit-server-sdk') as {
      RoomServiceClient: new (
        host: string,
        key: string,
        secret: string,
      ) => {
        removeParticipant: (room: string, identity: string) => Promise<void>;
      };
    };
    const client = new RoomServiceClient(
      config.httpUrl,
      config.apiKey,
      config.apiSecret,
    );
    await client.removeParticipant(roomName, identity);
  } catch {
    // non-fatal — participant may already be gone
  }
}

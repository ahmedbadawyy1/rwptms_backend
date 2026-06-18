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
      opts: { identity: string; name: string },
    ) => {
      addGrant: (grant: Record<string, unknown>) => void;
      toJwt: () => Promise<string>;
    };
  };

  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity: options.identity,
    name: options.name,
  });

  at.addGrant({
    room: options.roomName,
    roomJoin: true,
    canPublish: options.canPublish ?? true,
    canSubscribe: options.canSubscribe ?? true,
    canPublishData: options.canPublishData ?? true,
  });

  return at.toJwt();
}

export async function ensureLivekitRoom(
  config: LivekitConfig,
  roomName: string,
  maxParticipants = 50,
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

jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    listLivekitParticipants: jest.fn(),
    removeLivekitParticipant: jest.fn().mockResolvedValue(undefined),
    muteLivekitPublishedTrack: jest.fn().mockResolvedValue(undefined),
    updateLivekitParticipantPermissions: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  listLivekitParticipants,
  muteLivekitPublishedTrack,
} from '@rwptms/shared';
import { MeetingService } from './meeting.service';
import { MeetingModerationService } from './meeting-moderation.service';
import { RedisService } from './redis.service';
import {
  DEVICE_SESSION_STALE_MS,
  MeetingSessionService,
  additionalLivekitIdentity,
  primaryLivekitIdentity,
  type MeetingDeviceSession,
} from './meeting-session.service';

const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;
const muteTrack = muteLivekitPublishedTrack as jest.MockedFunction<
  typeof muteLivekitPublishedTrack
>;

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

function device(
  partial: Partial<MeetingDeviceSession> &
    Pick<MeetingDeviceSession, 'sessionId' | 'userId' | 'identity'>,
): MeetingDeviceSession {
  return {
    participantId: partial.participantId ?? randomUUID(),
    deviceLabel: 'web',
    platform: 'web',
    role: 'primary',
    connectedAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: new Date().toISOString(),
    ...partial,
  };
}

describe('MeetingService stale prune and device promotion', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let service: MeetingService;
  const meetingIds: string[] = [];
  const leftAtExecute = jest.fn().mockResolvedValue(undefined);
  const participants = new Map<string, Record<string, unknown>>();
  const handleHostLeft = jest.fn();
  const isActiveHostParticipant = jest.fn().mockResolvedValue(false);
  const meetingRecord = {
    id: '',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-room',
    status: 'live',
    hostUserId: null as string | null,
    hostSecretHash: null,
  };
  const participantRepo = {
    findOne: jest.fn(async ({ where }: { where: Record<string, string> }) => {
      if (where.id) return participants.get(where.id) ?? null;
      if (where.userId) {
        return (
          [...participants.values()].find((row) => row.userId === where.userId) ??
          null
        );
      }
      return null;
    }),
    find: jest.fn().mockResolvedValue([]),
    createQueryBuilder: jest.fn(() => ({
      update: () => ({
        set: () => ({
          where: () => ({ execute: leftAtExecute }),
        }),
      }),
    })),
  };
  const meetingRepo = {
    findOne: jest.fn(async () => meetingRecord),
  };

  beforeAll(() => {
    redis = redisService();
    sessions = new MeetingSessionService(redis);
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      {} as never,
      {} as never,
      sessions,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        onIdentityJoined: jest.fn(),
        onParticipantJoined: jest.fn(),
        handleHostLeft,
        isActiveHostParticipant,
        cancelGraceForMeeting: jest.fn(),
        userCanModerate: jest.fn().mockResolvedValue(true),
      } as never,
      { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never,
    );
  });

  beforeEach(() => {
    leftAtExecute.mockClear();
    handleHostLeft.mockClear();
    isActiveHostParticipant.mockClear().mockResolvedValue(false);
    listLivekit.mockReset().mockResolvedValue([]);
    muteTrack.mockClear();
    participants.clear();
    meetingRecord.id = '';
    meetingRecord.hostUserId = null;
  });

  afterEach(async () => {
    await Promise.all(meetingIds.splice(0).map((id) => sessions.purge(id)));
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function nextMeetingId(): string {
    const id = randomUUID();
    meetingIds.push(id);
    meetingRecord.id = id;
    meetingRecord.livekitRoom = `rwptms-meeting-${id}`;
    return id;
  }

  function rememberParticipant(row: Record<string, unknown>) {
    participants.set(String(row.id), row);
  }

  it('keeps a crashed-heartbeat device on the roster when LiveKit still has the identity', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    const staleAt = new Date(
      Date.now() - DEVICE_SESSION_STALE_MS - 1_000,
    ).toISOString();
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'Ada',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-1',
        participantId,
        userId,
        identity,
        lastSeenAt: staleAt,
      }),
    );
    listLivekit.mockResolvedValue([{ identity }]);

    await service.reconcileStaleDevices(meetingRecord as never);

    expect(await sessions.getDeviceBySessionId(meetingId, 'session-1')).toMatchObject({
      identity,
    });
    expect(await sessions.listParticipants(meetingId)).toHaveLength(1);
    expect(leftAtExecute).not.toHaveBeenCalled();
    expect(handleHostLeft).not.toHaveBeenCalled();
  });

  it('removes a crashed client from roster and DB only when absent from LiveKit', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    const staleAt = new Date(
      Date.now() - DEVICE_SESSION_STALE_MS - 1_000,
    ).toISOString();
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'host',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'Host',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-1',
        participantId,
        userId,
        identity,
        lastSeenAt: staleAt,
      }),
    );
    listLivekit.mockResolvedValue([]);

    await service.reconcileStaleDevices(meetingRecord as never);

    expect(await sessions.getDeviceBySessionId(meetingId, 'session-1')).toBeNull();
    expect(await sessions.listParticipants(meetingId)).toHaveLength(0);
    expect(leftAtExecute).toHaveBeenCalled();
    expect(handleHostLeft).toHaveBeenCalledWith(meetingId, participantId);
  });

  it('promotes a secondary device without rewriting its LiveKit identity', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const primary = primaryLivekitIdentity(userId);
    const secondary = additionalLivekitIdentity(userId, 'session-2');
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'Ada',
      identity: primary,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-1',
        participantId,
        userId,
        identity: primary,
      }),
    );
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-2',
        participantId,
        userId,
        identity: secondary,
        role: 'secondary',
      }),
    );

    const result = await service.leaveDeviceSession(
      meetingId,
      userId,
      'org-1',
      'session-1',
    );

    expect(result.leftMeeting).toBe(false);
    const promoted = await sessions.getDeviceBySessionId(meetingId, 'session-2');
    expect(promoted).toMatchObject({
      sessionId: 'session-2',
      role: 'primary',
      identity: secondary,
    });
    expect(promoted?.identity).not.toBe(primary);
    expect(await sessions.listParticipants(meetingId)).toEqual([
      expect.objectContaining({
        participantId,
        identity: secondary,
      }),
    ]);
  });

  it('lets subsequent moderation reach the promoted device identity', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const hostUserId = randomUUID();
    const participantId = randomUUID();
    const primary = primaryLivekitIdentity(userId);
    const secondary = additionalLivekitIdentity(userId, 'session-2');
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'Ada',
      identity: primary,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-1',
        participantId,
        userId,
        identity: primary,
      }),
    );
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-2',
        participantId,
        userId,
        identity: secondary,
        role: 'secondary',
      }),
    );

    await service.leaveDeviceSession(meetingId, userId, 'org-1', 'session-1');

    listLivekit.mockResolvedValue([
      {
        identity: secondary,
        tracks: [{ source: 'microphone', sid: 'TR_MIC' }],
      },
    ]);

    const moderation = new MeetingModerationService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      { save: jest.fn(), create: jest.fn((row) => row) } as never,
      sessions,
      {
        userCanModerate: jest.fn().mockResolvedValue(true),
        isActiveHostParticipant: jest.fn().mockResolvedValue(false),
      } as never,
      {
        banParticipant: jest.fn(),
        assertNotBanned: jest.fn(),
      } as never,
    );

    await moderation.muteParticipant(
      meetingId,
      'org-1',
      hostUserId,
      participantId,
    );

    expect(muteTrack).toHaveBeenCalledWith(
      expect.anything(),
      meetingRecord.livekitRoom,
      secondary,
      'TR_MIC',
      true,
    );
  });
});

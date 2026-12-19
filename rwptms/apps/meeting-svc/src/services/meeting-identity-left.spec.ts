import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { MeetingService } from './meeting.service';
import { RedisService } from './redis.service';
import {
  MeetingSessionService,
  additionalLivekitIdentity,
  primaryLivekitIdentity,
  type MeetingDeviceSession,
} from './meeting-session.service';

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

describe('MeetingService LiveKit identity leave', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let service: MeetingService;
  const meetingIds: string[] = [];
  const leftAtExecute = jest.fn().mockResolvedValue(undefined);
  const whereCalls: Array<Record<string, unknown>> = [];
  const participants = new Map<string, Record<string, unknown>>();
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
    createQueryBuilder: jest.fn(() => ({
      update: () => ({
        set: () => ({
          where: (_sql: string, params: Record<string, unknown>) => {
            whereCalls.push(params);
            return { execute: leftAtExecute };
          },
        }),
      }),
    })),
  };
  const meetingRepo = {
    findOne: jest.fn().mockResolvedValue(null),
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
        handleHostLeft: jest.fn(),
        isActiveHostParticipant: jest.fn().mockResolvedValue(false),
        cancelGraceForMeeting: jest.fn(),
        userCanModerate: jest.fn().mockResolvedValue(false),
      } as never,
      { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never,
    );
  });

  beforeEach(() => {
    leftAtExecute.mockClear();
    participantRepo.createQueryBuilder.mockClear();
    participantRepo.findOne.mockClear();
    whereCalls.length = 0;
    participants.clear();
  });

  afterEach(async () => {
    await Promise.all(meetingIds.splice(0).map((id) => sessions.purge(id)));
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function nextMeetingId(): string {
    const id = `be06-${randomUUID()}`;
    meetingIds.push(id);
    return id;
  }

  function rememberParticipant(row: Record<string, unknown>) {
    participants.set(String(row.id), row);
  }

  it('keeps the switched-in device after the displaced participant_left webhook', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'User 1',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-a',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_A',
      }),
    );

    await sessions.removeDeviceSession(meetingId, 'session-a');
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-b',
        participantId,
        userId,
        identity,
      }),
    );
    await service.onLivekitParticipantJoined(
      meetingId,
      identity,
      'PA_B',
      JSON.stringify({ sessionId: 'session-b' }),
    );

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_A',
    );

    expect(result.personLeft).toBe(false);
    expect(await sessions.getDeviceBySessionId(meetingId, 'session-b')).toMatchObject({
      sessionId: 'session-b',
      identity,
      livekitSid: 'PA_B',
    });
    expect(await sessions.listParticipants(meetingId)).toHaveLength(1);
    expect(leftAtExecute).not.toHaveBeenCalled();
  });

  it('processes a leave when the current device sid is still unbound', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'User 1',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-b',
        participantId,
        userId,
        identity,
      }),
    );

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_A',
    );

    expect(result.personLeft).toBe(true);
    expect(await sessions.getDeviceBySessionId(meetingId, 'session-b')).toBeNull();
    expect(leftAtExecute).toHaveBeenCalled();
  });

  it('does not rebind a late join for a displaced connection', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-b',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_B',
      }),
    );

    await service.onLivekitParticipantJoined(meetingId, identity, 'PA_A');

    expect(await sessions.getDeviceBySessionId(meetingId, 'session-b')).toMatchObject({
      livekitSid: 'PA_B',
    });
  });

  it('marks the participant left when the current device sid leaves', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    rememberParticipant({
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'User 1',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device({
        sessionId: 'session-b',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_B',
      }),
    );

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_B',
    );

    expect(result.personLeft).toBe(true);
    expect(await sessions.getDeviceBySessionId(meetingId, 'session-b')).toBeNull();
    expect(await sessions.listParticipants(meetingId)).toHaveLength(0);
    expect(leftAtExecute).toHaveBeenCalled();
  });

  it('removes only the additional device when that sid leaves', async () => {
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
      displayName: 'User 1',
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
        livekitSid: 'PA_1',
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
        livekitSid: 'PA_2',
      }),
    );

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      secondary,
      'PA_2',
    );

    expect(result.personLeft).toBe(false);
    expect(await sessions.getDeviceBySessionId(meetingId, 'session-1')).toMatchObject({
      livekitSid: 'PA_1',
    });
    expect(await sessions.getDeviceBySessionId(meetingId, 'session-2')).toBeNull();
    expect(await sessions.listParticipants(meetingId)).toHaveLength(1);
    expect(leftAtExecute).not.toHaveBeenCalled();
  });

  it('triggers the host-left handler when a portal host identity leaves', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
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
        sessionId: 'session-host',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_HOST',
      }),
    );
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_HOST',
    );

    expect(result.personLeft).toBe(true);
    expect(hostLeft).toHaveBeenCalledWith(meetingId, participantId);
    hostLeft.mockRestore();
  });

  it('cleans up a standalone Meet host without querying a non-uuid user_id', async () => {
    const meetingId = nextMeetingId();
    const participantId = randomUUID();
    const identity = `host-${participantId}`;
    rememberParticipant({
      id: participantId,
      meetingId,
      userId: null,
      role: 'host',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId: null,
      displayName: 'Meet Host',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(meetingId, identity);

    expect(result.personLeft).toBe(true);
    expect(await sessions.listParticipants(meetingId)).toHaveLength(0);
    expect(leftAtExecute).toHaveBeenCalled();
    expect(whereCalls.some((params) => params.uid === identity)).toBe(false);
    expect(whereCalls.some((params) => params.pid === participantId)).toBe(true);
    expect(hostLeft).toHaveBeenCalledWith(meetingId, participantId);
    hostLeft.mockRestore();
  });

  it('marks a Taskio user-<pid> identity left and transfers host when they are host', async () => {
    const meetingId = nextMeetingId();
    const participantId = randomUUID();
    const identity = `user-${participantId}`;
    rememberParticipant({
      id: participantId,
      meetingId,
      userId: null,
      role: 'host',
      identityType: 'TASKIO_USER',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId: null,
      displayName: 'Taskio Host',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(meetingId, identity);

    expect(result.personLeft).toBe(true);
    expect(await sessions.listParticipants(meetingId)).toHaveLength(0);
    expect(leftAtExecute).toHaveBeenCalled();
    expect(whereCalls.some((params) => params.pid === participantId)).toBe(true);
    expect(whereCalls.some((params) => params.uid === identity)).toBe(false);
    expect(hostLeft).toHaveBeenCalledWith(meetingId, participantId);
    hostLeft.mockRestore();
  });

  it('keeps guest leave cleanup unchanged', async () => {
    const meetingId = nextMeetingId();
    const participantId = randomUUID();
    const identity = `guest-${participantId}`;
    rememberParticipant({
      id: participantId,
      meetingId,
      userId: null,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId: null,
      displayName: 'Guest',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(meetingId, identity);

    expect(result.personLeft).toBe(true);
    expect(await sessions.listParticipants(meetingId)).toHaveLength(0);
    expect(leftAtExecute).toHaveBeenCalled();
    expect(whereCalls.some((params) => params.pid === participantId)).toBe(true);
    expect(hostLeft).not.toHaveBeenCalled();
    hostLeft.mockRestore();
  });
});

describe('MeetingService host leave while breakouts are open', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let service: MeetingService;
  const meetingIds: string[] = [];
  const participants = new Map<string, Record<string, unknown>>();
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
    createQueryBuilder: jest.fn(() => ({
      update: () => ({
        set: () => ({
          where: () => ({ execute: jest.fn().mockResolvedValue(undefined) }),
        }),
      }),
    })),
  };
  const breakoutService = {
    shouldSuppressMainLeave: jest.fn(),
  };

  function nextMeetingId(): string {
    const id = randomUUID();
    meetingIds.push(id);
    return id;
  }

  beforeAll(() => {
    redis = redisService();
    sessions = new MeetingSessionService(redis);
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      { findOne: jest.fn().mockResolvedValue(null) } as never,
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
        handleHostLeft: jest.fn(),
        isActiveHostParticipant: jest.fn(
          async (_meetingId: string, participantId: string) =>
            participants.get(participantId)?.role === 'host',
        ),
      } as never,
      { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never,
      undefined,
      undefined,
      undefined,
      breakoutService as never,
    );
  });

  afterEach(async () => {
    participants.clear();
    await Promise.all(meetingIds.splice(0).map((id) => sessions.purge(id)));
  });

  afterAll(async () => {
    await redis.getClient().quit().catch(() => undefined);
  });

  it('keeps an assigned participant in-meeting when they leave the main room', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    participants.set(participantId, {
      id: participantId,
      meetingId,
      userId,
      role: 'attendee',
    });
    await sessions.addParticipant(meetingId, 'org-1', {
      participantId,
      userId,
      displayName: 'Alice',
      identity,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    breakoutService.shouldSuppressMainLeave.mockResolvedValue(true);
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(meetingId, identity);

    expect(result.personLeft).toBe(false);
    expect(await sessions.listParticipants(meetingId)).toHaveLength(1);
    expect(hostLeft).not.toHaveBeenCalled();
    hostLeft.mockRestore();
  });

  it('still runs host-transfer when an unassigned host leaves the main room', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    participants.set(participantId, {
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
        sessionId: 'session-host-bo',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_HOST_BO',
      }),
    );
    breakoutService.shouldSuppressMainLeave.mockResolvedValue(false);
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_HOST_BO',
    );

    expect(breakoutService.shouldSuppressMainLeave).toHaveBeenCalledWith(
      meetingId,
      identity,
    );
    expect(result.personLeft).toBe(true);
    expect(hostLeft).toHaveBeenCalledWith(meetingId, participantId);
    hostLeft.mockRestore();
  });

  it('bypasses breakout suppression and starts host transfer when forced', async () => {
    const meetingId = nextMeetingId();
    const userId = randomUUID();
    const participantId = randomUUID();
    const identity = primaryLivekitIdentity(userId);
    participants.set(participantId, {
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
        sessionId: 'session-host-force',
        participantId,
        userId,
        identity,
        livekitSid: 'PA_HOST_FORCE',
      }),
    );
    breakoutService.shouldSuppressMainLeave.mockClear();
    breakoutService.shouldSuppressMainLeave.mockResolvedValue(true);
    const hostLeft = jest.spyOn(service, 'handleHostLeft').mockResolvedValue();

    const result = await service.onLivekitIdentityLeft(
      meetingId,
      identity,
      'PA_HOST_FORCE',
      { force: true },
    );

    expect(breakoutService.shouldSuppressMainLeave).not.toHaveBeenCalled();
    expect(result.personLeft).toBe(true);
    expect(hostLeft).toHaveBeenCalledWith(meetingId, participantId);
    hostLeft.mockRestore();
  });
});

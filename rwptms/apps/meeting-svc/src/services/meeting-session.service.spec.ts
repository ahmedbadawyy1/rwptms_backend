import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { RedisService } from './redis.service';
import {
  DEVICE_SESSION_STALE_MS,
  MeetingSessionService,
  type MeetingDeviceSession,
  type MeetingLiveSession,
  type SessionParticipant,
} from './meeting-session.service';

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

function participant(id: string): SessionParticipant {
  return {
    participantId: id,
    userId: `user-${id}`,
    displayName: `User ${id}`,
    identity: `u:user-${id}`,
    joinedAt: '2026-01-01T00:00:00.000Z',
  };
}

function device(id: string, lastSeenAt = new Date().toISOString()): MeetingDeviceSession {
  return {
    sessionId: id,
    participantId: id,
    userId: `user-${id}`,
    identity: `u:user-${id}`,
    deviceLabel: 'web',
    platform: 'web',
    role: 'primary',
    connectedAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt,
  };
}

describe('MeetingSessionService', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  const meetingIds: string[] = [];

  beforeAll(() => {
    redis = redisService();
    sessions = new MeetingSessionService(redis);
  });

  afterEach(async () => {
    await Promise.all(meetingIds.splice(0).map((id) => sessions.purge(id)));
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function nextMeetingId(): string {
    const id = `be05-${randomUUID()}`;
    meetingIds.push(id);
    return id;
  }

  it('migrates a legacy JSON blob on first read with identical content', async () => {
    const meetingId = nextMeetingId();
    const legacy: MeetingLiveSession = {
      meetingId,
      organizationId: 'org-1',
      startedAt: '2026-01-01T00:00:00.000Z',
      purgeAt: null,
      ended: false,
      waitingTickets: {
        t1: {
          ticketId: 't1',
          status: 'waiting',
          displayName: 'Guest',
          isGuest: true,
          requestedAt: '2026-01-01T00:00:01.000Z',
        },
      },
      participants: {
        p1: participant('p1'),
      },
      devices: {
        d1: device('d1', '2026-01-01T00:00:02.000Z'),
      },
      handsRaised: { p1: 1 },
      chat: [
        {
          id: 'c1',
          meetingId,
          body: 'hello',
          messageType: 'text',
          sentAt: '2026-01-01T00:00:03.000Z',
        },
      ],
      hasLiveDoc: true,
      hasWhiteboard: true,
      whiteboardId: 'wb-1',
      liveDocEditors: ['p1'],
      liveDocWriteRequests: [],
      whiteboardEditorId: 'p1',
      whiteboardWriteRequests: [],
      recording: {
        recordingId: 'r1',
        status: 'recording',
        startedAt: '2026-01-01T00:00:04.000Z',
        startedByUserId: 'user-p1',
      },
      moderation: {
        muteAllActive: true,
        allowParticipantsToUnmute: false,
        mutedByHost: ['p1'],
      },
    };

    await redis.set(`meeting:session:${meetingId}`, JSON.stringify(legacy), 600);
    const migrated = await sessions.get(meetingId);

    expect(migrated).toMatchObject({
      meetingId,
      organizationId: 'org-1',
      startedAt: legacy.startedAt,
      ended: false,
      hasLiveDoc: true,
      hasWhiteboard: true,
      whiteboardId: 'wb-1',
      liveDocEditors: ['p1'],
      whiteboardEditorId: 'p1',
    });
    expect(migrated?.participants).toEqual(legacy.participants);
    expect(migrated?.devices).toEqual(legacy.devices);
    expect(migrated?.waitingTickets).toEqual(legacy.waitingTickets);
    expect(migrated?.handsRaised).toEqual(legacy.handsRaised);
    expect(migrated?.chat).toEqual(legacy.chat);
    expect(migrated?.recording).toEqual(legacy.recording);
    expect(migrated?.moderation).toEqual(legacy.moderation);
    expect(await redis.get(`meeting:session:${meetingId}`)).toBeNull();
    expect(await redis.exists(`meeting:session:${meetingId}:meta`)).toBe(true);
    expect(await redis.hget(`meeting:session:${meetingId}:identity`, 'u:user-d1')).toBe(
      'd1',
    );
  });

  it('heartbeat updates only the touched device field', async () => {
    const meetingId = nextMeetingId();
    await sessions.addParticipant(meetingId, 'org-1', participant('p1'));
    await sessions.addParticipant(meetingId, 'org-1', participant('p2'));
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device('d1', '2026-01-01T00:00:00.000Z'),
    );
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device('d2', '2026-01-01T00:00:00.000Z'),
    );

    const keys = sessions.sessionKeys(meetingId);
    const participantsBefore = await redis.hgetall(keys[2]);
    const devicesBefore = await redis.hgetall(keys[3]);
    const metaBefore = await redis.hgetall(keys[1]);

    const touched = await sessions.touchDeviceSession(meetingId, 'd1', {
      micEnabled: true,
    });

    const participantsAfter = await redis.hgetall(keys[2]);
    const devicesAfter = await redis.hgetall(keys[3]);
    const metaAfter = await redis.hgetall(keys[1]);

    expect(touched?.sessionId).toBe('d1');
    expect(touched?.micEnabled).toBe(true);
    expect(touched?.lastSeenAt).not.toBe('2026-01-01T00:00:00.000Z');
    expect(participantsAfter).toEqual(participantsBefore);
    expect(devicesAfter.d2).toBe(devicesBefore.d2);
    expect(devicesAfter.d1).not.toBe(devicesBefore.d1);
    expect(metaAfter.organizationId).toBe(metaBefore.organizationId);
    expect(await redis.get(keys[0])).toBeNull();
  });

  it('keeps participants and devices after 50 parallel heartbeats, joins, and leaves', async () => {
    const meetingId = nextMeetingId();
    await sessions.getOrCreate(meetingId, 'org-1');

    for (let i = 0; i < 20; i++) {
      const id = `seed-${i}`;
      await sessions.addParticipant(meetingId, 'org-1', participant(id));
      await sessions.upsertDeviceSession(meetingId, 'org-1', device(id));
    }

    const ops: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i++) {
      const id = `seed-${i}`;
      ops.push(sessions.touchDeviceSession(meetingId, id));
    }
    for (let i = 0; i < 15; i++) {
      const id = `join-${i}`;
      ops.push(
        (async () => {
          await sessions.addParticipant(meetingId, 'org-1', participant(id));
          await sessions.upsertDeviceSession(meetingId, 'org-1', device(id));
        })(),
      );
    }
    for (let i = 0; i < 15; i++) {
      const id = `seed-${i}`;
      ops.push(
        (async () => {
          await sessions.removeDeviceSession(meetingId, id);
          await sessions.removeParticipant(meetingId, id);
        })(),
      );
    }

    expect(ops).toHaveLength(50);
    await Promise.all(ops);

    const live = await sessions.get(meetingId);
    const participantIds = Object.keys(live?.participants ?? {}).sort();
    const deviceIds = Object.keys(live?.devices ?? {}).sort();
    const expectedParticipants = [
      ...Array.from({ length: 5 }, (_, i) => `seed-${i + 15}`),
      ...Array.from({ length: 15 }, (_, i) => `join-${i}`),
    ].sort();
    const expectedDevices = expectedParticipants;

    expect(participantIds).toEqual(expectedParticipants);
    expect(deviceIds).toEqual(expectedDevices);
    for (let i = 15; i < 20; i++) {
      expect(live?.devices[`seed-${i}`]?.lastSeenAt).toBeTruthy();
    }
  });

  it('keeps a stale device whose identity is still present in LiveKit', async () => {
    const meetingId = nextMeetingId();
    const staleAt = new Date(Date.now() - DEVICE_SESSION_STALE_MS - 1_000).toISOString();
    await sessions.upsertDeviceSession(meetingId, 'org-1', device('s1', staleAt));

    const pruned = await sessions.pruneStaleDevices(meetingId, ['u:user-s1']);

    expect(pruned).toEqual([]);
    expect(await sessions.getDeviceBySessionId(meetingId, 's1')).toMatchObject({
      sessionId: 's1',
      identity: 'u:user-s1',
    });
  });

  it('redeems an admitted waiting ticket once and replays for the same caller', async () => {
    const meetingId = nextMeetingId();
    const ticketId = randomUUID();
    await sessions.addWaitingTicket(meetingId, 'org-1', {
      ticketId,
      status: 'admitted',
      displayName: 'Mina',
      isGuest: false,
      requestedAt: new Date().toISOString(),
    });

    const claimed = await sessions.redeemWaitingTicket(meetingId, ticketId, 'caller-a');
    const replay = await sessions.redeemWaitingTicket(meetingId, ticketId, 'caller-a');
    const other = await sessions.redeemWaitingTicket(meetingId, ticketId, 'caller-b');

    expect(claimed.result).toBe('claimed');
    expect(claimed.ticket?.status).toBe('redeemed');
    expect(replay.result).toBe('replay');
    expect(other.result).toBe('taken');
  });

  it('patches whiteboard permission fields without rewriting the whole session', async () => {
    const meetingId = nextMeetingId();
    await sessions.getOrCreate(meetingId, 'org-1');
    await sessions.addParticipant(meetingId, 'org-1', participant('keep-me'));
    await sessions.patchWhiteboardPermissions(meetingId, 'org-1', {
      whiteboardEditorId: 'editor-1',
      whiteboardWriteRequests: [
        {
          participantId: 'p-1',
          displayName: 'Pat',
          requestedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const session = await sessions.get(meetingId);
    expect(session?.whiteboardEditorId).toBe('editor-1');
    expect(session?.whiteboardWriteRequests).toHaveLength(1);
    expect(session?.participants['keep-me']?.participantId).toBe('keep-me');
  });

  it('prunes a stale device only when its identity is absent from LiveKit', async () => {
    const meetingId = nextMeetingId();
    const staleAt = new Date(Date.now() - DEVICE_SESSION_STALE_MS - 1_000).toISOString();
    await sessions.upsertDeviceSession(meetingId, 'org-1', device('s1', staleAt));
    await sessions.upsertDeviceSession(
      meetingId,
      'org-1',
      device('s2', new Date().toISOString()),
    );

    const pruned = await sessions.pruneStaleDevices(meetingId, ['u:user-s2']);

    expect(pruned.map((d) => d.sessionId)).toEqual(['s1']);
    expect(await sessions.getDeviceBySessionId(meetingId, 's1')).toBeNull();
    expect(await sessions.getDeviceBySessionId(meetingId, 's2')).toMatchObject({
      sessionId: 's2',
    });
  });
});

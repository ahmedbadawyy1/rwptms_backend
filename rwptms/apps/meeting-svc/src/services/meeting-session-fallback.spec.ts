import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { RedisService } from './redis.service';
import {
  MeetingSessionService,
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

describe('MeetingSessionService memory fallback', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalMax = process.env.MEETING_SESSION_MEMORY_FALLBACK_MAX;
  let redis: RedisService;
  const meetingIds: string[] = [];

  beforeAll(() => {
    redis = redisService();
  });

  afterEach(async () => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalMax === undefined) {
      delete process.env.MEETING_SESSION_MEMORY_FALLBACK_MAX;
    } else {
      process.env.MEETING_SESSION_MEMORY_FALLBACK_MAX = originalMax;
    }
    jest.restoreAllMocks();
    await Promise.all(
      meetingIds
        .splice(0)
        .map((id) => redis.delMany(new MeetingSessionService(redis).sessionKeys(id))),
    );
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function nextMeetingId(): string {
    const id = `be27-${randomUUID()}`;
    meetingIds.push(id);
    return id;
  }

  function failRedis(): void {
    jest.spyOn(redis, 'eval').mockRejectedValue(new Error('redis down'));
    jest.spyOn(redis, 'hgetall').mockRejectedValue(new Error('redis down'));
    jest.spyOn(redis, 'hget').mockRejectedValue(new Error('redis down'));
    jest.spyOn(redis, 'lrange').mockRejectedValue(new Error('redis down'));
    jest.spyOn(redis, 'delMany').mockRejectedValue(new Error('redis down'));
  }

  it('serves the bounded fallback while Redis is down', async () => {
    process.env.NODE_ENV = 'test';
    const sessions = new MeetingSessionService(redis);
    const meetingId = nextMeetingId();
    await sessions.addParticipant(meetingId, 'org-1', participant('p1'));

    failRedis();
    const duringOutage = await sessions.get(meetingId);
    expect(duringOutage?.participants.p1?.participantId).toBe('p1');
  });

  it('does not serve stale fallback after Redis recovers with no session', async () => {
    process.env.NODE_ENV = 'test';
    const sessions = new MeetingSessionService(redis);
    const meetingId = nextMeetingId();
    await sessions.addParticipant(meetingId, 'org-1', participant('p1'));
    expect((await sessions.get(meetingId))?.participants.p1).toBeTruthy();

    await redis.delMany(sessions.sessionKeys(meetingId));

    expect(await sessions.get(meetingId)).toBeNull();
  });

  it('prefers recovered Redis data over a fallback copy', async () => {
    process.env.NODE_ENV = 'test';
    const sessions = new MeetingSessionService(redis);
    const meetingId = nextMeetingId();
    await sessions.addParticipant(meetingId, 'org-1', participant('p1'));

    failRedis();
    await sessions.addParticipant(meetingId, 'org-1', participant('p2'));
    expect((await sessions.get(meetingId))?.participants.p2).toBeTruthy();

    jest.restoreAllMocks();
    const recovered = await sessions.get(meetingId);
    expect(recovered?.participants.p1).toBeTruthy();
    expect(recovered?.participants.p2).toBeUndefined();
  });

  it('evicts oldest fallback sessions when the max entry cap is exceeded', async () => {
    process.env.NODE_ENV = 'test';
    process.env.MEETING_SESSION_MEMORY_FALLBACK_MAX = '2';
    const sessions = new MeetingSessionService(redis);
    const first = nextMeetingId();
    const second = nextMeetingId();
    const third = nextMeetingId();

    await sessions.getOrCreate(first, 'org-1');
    await sessions.getOrCreate(second, 'org-1');
    await sessions.getOrCreate(third, 'org-1');

    failRedis();
    expect(await sessions.get(first)).toBeNull();
    expect(await sessions.get(second)).not.toBeNull();
    expect(await sessions.get(third)).not.toBeNull();
  });

  it('surfaces Redis errors in production instead of using fallback', async () => {
    process.env.NODE_ENV = 'production';
    const sessions = new MeetingSessionService(redis);
    const meetingId = nextMeetingId();
    failRedis();
    await expect(sessions.get(meetingId)).rejects.toThrow('redis down');
  });
});

jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    listLivekitParticipants: jest.fn(),
    sendLivekitRoomData: jest.fn(),
    updateLivekitParticipantGrant: jest.fn(),
  };
});

import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  listLivekitParticipants,
  sendLivekitRoomData,
  updateLivekitParticipantGrant,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import {
  MEETING_HOST_GRACE_INDEX,
  MeetingHostService,
  meetingHostGraceKey,
  meetingHostHashKey,
  meetingHostTransferLockKey,
  pickHostSuccessor,
  type HostSuccessorCandidate,
} from './meeting-host.service';
import { RedisService } from './redis.service';
import { MeetingSessionService } from './meeting-session.service';
import { MEET_HOST_TRANSFER_METRIC_KEY } from '../constants/meeting.enums';

const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const updateGrant = updateLivekitParticipantGrant as jest.MockedFunction<
  typeof updateLivekitParticipantGrant
>;

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

function config(overrides: Record<string, string> = {}): ConfigService {
  return {
    get: (key: string) => {
      if (key === 'REDIS_URL') {
        return process.env.REDIS_URL ?? 'redis://localhost:6379';
      }
      return overrides[key];
    },
  } as ConfigService;
}

function candidate(
  partial: Partial<HostSuccessorCandidate> &
    Pick<HostSuccessorCandidate, 'participantId'>,
): HostSuccessorCandidate {
  return {
    joinedAt: '2026-01-01T00:00:00.000Z',
    connected: true,
    ...partial,
  };
}

describe('pickHostSuccessor', () => {
  it('prefers connected co-hosts over earlier authenticated users', () => {
    const coHost = candidate({
      participantId: 'c-late',
      joinedAt: '2026-01-01T00:05:00.000Z',
      role: 'co_host',
      userId: 'u-co',
    });
    const authed = candidate({
      participantId: 'a-early',
      joinedAt: '2026-01-01T00:00:00.000Z',
      userId: 'u-a',
    });
    expect(pickHostSuccessor([authed, coHost], ['c-late'])?.participantId).toBe(
      'c-late',
    );
  });

  it('prefers authenticated users over guests', () => {
    const guest = candidate({
      participantId: 'g-early',
      joinedAt: '2026-01-01T00:00:00.000Z',
      identity: 'guest-g-early',
      identityType: 'GUEST',
    });
    const authed = candidate({
      participantId: 'a-late',
      joinedAt: '2026-01-01T00:09:00.000Z',
      userId: 'u-a',
      identity: 'u:u-a',
    });
    expect(pickHostSuccessor([guest, authed])?.participantId).toBe('a-late');
  });

  it('orders each bucket by joinedAt then participantId', () => {
    const laterId = candidate({
      participantId: 'b-id',
      joinedAt: '2026-01-01T00:00:00.000Z',
      userId: 'u-b',
    });
    const earlierId = candidate({
      participantId: 'a-id',
      joinedAt: '2026-01-01T00:00:00.000Z',
      userId: 'u-a',
    });
    const laterJoin = candidate({
      participantId: 'z-id',
      joinedAt: '2026-01-01T00:00:01.000Z',
      userId: 'u-z',
    });
    expect(
      pickHostSuccessor([laterId, laterJoin, earlierId])?.participantId,
    ).toBe('a-id');
  });

  it('ignores disconnected candidates', () => {
    expect(
      pickHostSuccessor([
        candidate({
          participantId: 'gone',
          userId: 'u-gone',
          connected: false,
        }),
        candidate({
          participantId: 'here',
          userId: 'u-here',
          joinedAt: '2026-01-01T00:01:00.000Z',
        }),
      ])?.participantId,
    ).toBe('here');
  });
});

describe('MeetingHostService', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let host: MeetingHostService;
  const meetingIds: string[] = [];
  const meetings = new Map<string, Meeting>();
  const participants = new Map<string, MeetingParticipant>();

  const meetingRepo = {
    findOne: jest.fn(async ({ where }: { where: { id: string } }) => {
      return meetings.get(where.id) ?? null;
    }),
    save: jest.fn(async (row: Meeting) => {
      meetings.set(row.id, row);
      return row;
    }),
  };

  const participantRepo = {
    find: jest.fn(
      async ({
        where,
      }: {
        where: { meetingId: string; role?: string };
      }) => {
        return [...participants.values()].filter((row) => {
          if (row.meetingId !== where.meetingId) return false;
          if (where.role && row.role !== where.role) return false;
          return true;
        });
      },
    ),
    findOne: jest.fn(
      async ({
        where,
      }: {
        where: {
          id?: string;
          meetingId?: string;
          userId?: string;
          role?: string;
        };
      }) => {
        return (
          [...participants.values()].find((row) => {
            if (where.id && row.id !== where.id) return false;
            if (where.meetingId && row.meetingId !== where.meetingId) {
              return false;
            }
            if (where.userId && row.userId !== where.userId) return false;
            if (where.role && row.role !== where.role) return false;
            return true;
          }) ?? null
        );
      },
    ),
    save: jest.fn(async (row: MeetingParticipant) => {
      participants.set(row.id, row);
      return row;
    }),
  };

  beforeAll(() => {
    redis = redisService();
    sessions = new MeetingSessionService(redis);
  });

  beforeEach(() => {
    meetings.clear();
    participants.clear();
    listLivekit.mockReset();
    sendRoomData.mockReset();
    updateGrant.mockReset();
    listLivekit.mockResolvedValue([]);
    sendRoomData.mockResolvedValue(undefined);
    updateGrant.mockResolvedValue(undefined);
    host = new MeetingHostService(
      config(),
      redis,
      sessions,
      meetingRepo as never,
      participantRepo as never,
    );
  });

  afterEach(async () => {
    host.onModuleDestroy();
    await Promise.all(
      meetingIds.splice(0).map(async (id) => {
        await sessions.purge(id);
        await redis.delMany([
          meetingHostHashKey(id),
          meetingHostGraceKey(id),
          meetingHostTransferLockKey(id),
        ]);
        await redis.srem(MEETING_HOST_GRACE_INDEX, id);
      }),
    );
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function seedMeeting(opts?: {
    hostUserId?: string | null;
    originalHostId?: string;
  }) {
    const meetingId = randomUUID();
    meetingIds.push(meetingId);
    const hostUserId = opts?.hostUserId === undefined ? randomUUID() : opts.hostUserId;
    const originalHostId = opts?.originalHostId ?? randomUUID();
    const meeting = {
      id: meetingId,
      organizationId: randomUUID(),
      hostUserId,
      organizerIdentityId: null,
      livekitRoom: `rwptms-meeting-${meetingId}`,
      status: 'live',
    } as Meeting;
    meetings.set(meetingId, meeting);
    return { meeting, meetingId, hostUserId, originalHostId };
  }

  function addParticipantRow(
    meetingId: string,
    partial: Partial<MeetingParticipant> & { id: string },
  ): MeetingParticipant {
    const row = {
      meetingId,
      participantType: partial.userId ? 'internal' : 'external',
      userId: partial.userId ?? null,
      taskioIdentityId: null,
      identityType: partial.userId ? 'TASKIO_USER' : 'GUEST',
      displayName: partial.displayName ?? 'Participant',
      role: partial.role ?? 'attendee',
      joinedAt: partial.joinedAt ?? new Date('2026-01-01T00:00:00.000Z'),
      leftAt: null,
      ...partial,
    } as MeetingParticipant;
    participants.set(row.id, row);
    return row;
  }

  async function seat(
    meeting: Meeting,
    row: MeetingParticipant,
    identity: string,
    joinedAt: string,
  ) {
    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: row.id,
      userId: row.userId,
      displayName: row.displayName ?? 'Participant',
      identity,
      joinedAt,
    });
  }

  function liveFromRoster(identities: string[]) {
    listLivekit.mockResolvedValue(identities.map((identity) => ({ identity })));
  }

  it('keeps host grace when a rejoin token is issued before the host is back in the room', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const hostRow = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
      displayName: 'Host',
    });
    const guest = addParticipantRow(meetingId, {
      id: randomUUID(),
      role: 'attendee',
      displayName: 'Guest',
    });
    await seat(meeting, hostRow, `u:${hostUserId}`, '2026-01-01T00:00:00.000Z');
    await seat(meeting, guest, `guest-${guest.id}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`guest-${guest.id}`]);

    await host.handleHostLeft(meetingId, originalHostId);
    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(true);

    await host.onParticipantJoined(meetingId, originalHostId);

    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(true);
    await redis.del(meetingHostGraceKey(meetingId));
    expect(await host.evaluateHostTransfer(meetingId)).toBe(true);
    expect(participants.get(guest.id)?.role).toBe('host');
    expect(participants.get(originalHostId)?.role).toBe('attendee');
  });

  it('does not transfer when the host reconnects during the 15s grace', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const hostRow = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
      displayName: 'Host',
    });
    const guest = addParticipantRow(meetingId, {
      id: randomUUID(),
      role: 'attendee',
      displayName: 'Guest',
    });
    await seat(meeting, hostRow, `u:${hostUserId}`, '2026-01-01T00:00:00.000Z');
    await seat(meeting, guest, `guest-${guest.id}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`u:${hostUserId}`, `guest-${guest.id}`]);

    await host.handleHostLeft(meetingId, originalHostId);
    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(true);
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.host_reconnecting',
        meetingId,
      }),
      'meeting.control',
    );

    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: originalHostId,
      userId: hostUserId,
      displayName: 'Host',
      identity: `u:${hostUserId}`,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await host.onParticipantJoined(meetingId, originalHostId);

    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(false);
    await redis.del(meetingHostGraceKey(meetingId));
    const transferred = await host.evaluateHostTransfer(meetingId);
    expect(transferred).toBe(false);
    expect(participants.get(originalHostId)?.role).toBe('host');
    expect(participants.get(guest.id)?.role).toBe('attendee');
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.host_changed',
        reason: 'grace_cancelled',
        hostParticipantId: originalHostId,
      }),
      'meeting.control',
    );
  });

  it('does not transfer while another instance holds the lock', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const hostRow = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const next = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'attendee',
    });
    await seat(meeting, next, `u:${next.userId}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`u:${next.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await redis.del(meetingHostGraceKey(meetingId));
    await redis.setNxPx(meetingHostTransferLockKey(meetingId), '1', 5000);

    const transferred = await host.evaluateHostTransfer(meetingId);
    expect(transferred).toBe(false);
    expect(participants.get(originalHostId)?.role).toBe('host');
    expect(participants.get(next.id)?.role).toBe('attendee');
    expect(hostRow.role).toBe('host');
  });

  it('cancels grace when the meeting ends before expiry', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    await host.handleHostLeft(meetingId, originalHostId);
    meeting.status = 'ended';
    await host.cancelGraceForMeeting(meetingId);
    await redis.del(meetingHostGraceKey(meetingId));
    expect(await host.evaluateHostTransfer(meetingId)).toBe(false);
    expect(participants.get(originalHostId)?.role).toBe('host');
  });

  it('does not release a host-transfer lock owned by another holder', async () => {
    const { meetingId } = seedMeeting();
    const key = meetingHostTransferLockKey(meetingId);
    await redis.setNxPx(key, 'owner-a', 5000);
    await redis.eval(
      `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`,
      [key],
      ['owner-b'],
    );
    expect(await redis.get(key)).toBe('owner-a');
    await redis.eval(
      `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`,
      [key],
      ['owner-a'],
    );
    expect(await redis.get(key)).toBeNull();
  });

  it('lets only one of two concurrent evaluations transfer host', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const hostRow = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const a = addParticipantRow(meetingId, {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: randomUUID(),
      role: 'attendee',
      joinedAt: new Date('2026-01-01T00:01:00.000Z'),
    });
    const b = addParticipantRow(meetingId, {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      userId: randomUUID(),
      role: 'attendee',
      joinedAt: new Date('2026-01-01T00:02:00.000Z'),
    });
    await seat(meeting, a, `u:${a.userId}`, '2026-01-01T00:01:00.000Z');
    await seat(meeting, b, `u:${b.userId}`, '2026-01-01T00:02:00.000Z');
    liveFromRoster([`u:${a.userId}`, `u:${b.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await sessions.purge(meetingId);
    await seat(meeting, a, `u:${a.userId}`, '2026-01-01T00:01:00.000Z');
    await seat(meeting, b, `u:${b.userId}`, '2026-01-01T00:02:00.000Z');
    await redis.del(meetingHostGraceKey(meetingId));

    const results = await Promise.all([
      host.evaluateHostTransfer(meetingId),
      host.evaluateHostTransfer(meetingId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(participants.get(a.id)?.role).toBe('host');
    expect(participants.get(b.id)?.role).toBe('attendee');
    expect(participants.get(hostRow.id)?.role).toBe('attendee');
    expect(meeting.hostUserId).toBe(a.userId);
  });

  it('reclaims host when the original host returns under auto policy', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const original = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const temp = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'attendee',
    });
    await seat(meeting, temp, `u:${temp.userId}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`u:${temp.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await redis.del(meetingHostGraceKey(meetingId));
    expect(await host.evaluateHostTransfer(meetingId)).toBe(true);
    expect(participants.get(temp.id)?.role).toBe('host');

    await seat(
      meeting,
      original,
      `u:${hostUserId}`,
      '2026-01-01T00:10:00.000Z',
    );
    liveFromRoster([`u:${temp.userId}`, `u:${hostUserId}`]);
    await host.onParticipantJoined(meetingId, originalHostId);

    expect(participants.get(originalHostId)?.role).toBe('host');
    expect(participants.get(temp.id)?.role).toBe('co_host');
    expect(meeting.hostUserId).toBe(hostUserId);
    expect(await host.userCanModerate(meeting, hostUserId!)).toBe(true);
    expect(await host.userCanModerate(meeting, temp.userId!)).toBe(true);
  });

  it('does not reclaim when MEET_ORIGINAL_HOST_RECLAIM=manual', async () => {
    host.onModuleDestroy();
    host = new MeetingHostService(
      config({ MEET_ORIGINAL_HOST_RECLAIM: 'manual' }),
      redis,
      sessions,
      meetingRepo as never,
      participantRepo as never,
    );
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const temp = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'attendee',
    });
    await seat(meeting, temp, `u:${temp.userId}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`u:${temp.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await redis.del(meetingHostGraceKey(meetingId));
    await host.evaluateHostTransfer(meetingId);

    await host.onParticipantJoined(meetingId, originalHostId);
    expect(participants.get(temp.id)?.role).toBe('host');
    expect(participants.get(originalHostId)?.role).toBe('attendee');
  });

  it('keeps hostUserId when the successor has no workspace user and authorizes by role', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const guestId = randomUUID();
    const guestUserLater = randomUUID();
    const guest = addParticipantRow(meetingId, {
      id: guestId,
      userId: null,
      role: 'attendee',
      identityType: 'GUEST',
    });
    await seat(meeting, guest, `guest-${guestId}`, '2026-01-01T00:01:00.000Z');
    liveFromRoster([`guest-${guestId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await redis.del(meetingHostGraceKey(meetingId));
    expect(await host.evaluateHostTransfer(meetingId)).toBe(true);

    expect(meeting.hostUserId).toBe(hostUserId);
    expect(participants.get(guestId)?.role).toBe('host');
    expect(await host.userCanModerate(meeting, hostUserId!)).toBe(false);

    guest.userId = guestUserLater;
    participants.set(guestId, guest);
    expect(await host.userCanModerate(meeting, guestUserLater)).toBe(true);
  });

  it('chooses a connected co-host first after the host is gone for more than 15s', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
    });
    const earlier = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'attendee',
      joinedAt: new Date('2026-01-01T00:01:00.000Z'),
    });
    const coHost = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'co_host',
      joinedAt: new Date('2026-01-01T00:05:00.000Z'),
    });
    await seat(meeting, earlier, `u:${earlier.userId}`, '2026-01-01T00:01:00.000Z');
    await seat(meeting, coHost, `u:${coHost.userId}`, '2026-01-01T00:05:00.000Z');
    liveFromRoster([`u:${earlier.userId}`, `u:${coHost.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    await redis.del(meetingHostGraceKey(meetingId));
    expect(await host.evaluateHostTransfer(meetingId)).toBe(true);
    expect(participants.get(coHost.id)?.role).toBe('host');
    expect(participants.get(earlier.id)?.role).toBe('attendee');
  });

  it('integration: host leaves, grace expires, successor assigned, original host returns', async () => {
    const { meeting, meetingId, hostUserId, originalHostId } = seedMeeting();
    const original = addParticipantRow(meetingId, {
      id: originalHostId,
      userId: hostUserId,
      role: 'host',
      displayName: 'Original',
    });
    const successor = addParticipantRow(meetingId, {
      id: randomUUID(),
      userId: randomUUID(),
      role: 'attendee',
      displayName: 'Successor',
    });
    await seat(
      meeting,
      original,
      `u:${hostUserId}`,
      '2026-01-01T00:00:00.000Z',
    );
    await seat(
      meeting,
      successor,
      `u:${successor.userId}`,
      '2026-01-01T00:01:00.000Z',
    );

    liveFromRoster([`u:${hostUserId}`, `u:${successor.userId}`]);
    await host.handleHostLeft(meetingId, originalHostId);
    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(true);

    await sessions.purge(meetingId);
    await seat(
      meeting,
      successor,
      `u:${successor.userId}`,
      '2026-01-01T00:01:00.000Z',
    );
    liveFromRoster([`u:${successor.userId}`]);
    await redis.del(meetingHostGraceKey(meetingId));
    await host.sweepExpiredHostGrace();

    expect(participants.get(successor.id)?.role).toBe('host');
    expect(participants.get(originalHostId)?.role).toBe('attendee');
    expect(meeting.hostUserId).toBe(successor.userId);
    expect(await host.userCanModerate(meeting, successor.userId!)).toBe(true);
    expect(updateGrant).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      `u:${successor.userId}`,
      expect.objectContaining({
        roomAdmin: true,
        metadata: expect.stringContaining('"role":"host"'),
      }),
    );

    const metric = await redis.get(MEET_HOST_TRANSFER_METRIC_KEY);
    expect(Number(metric ?? '0')).toBeGreaterThan(0);

    await seat(
      meeting,
      original,
      `u:${hostUserId}`,
      '2026-01-01T00:20:00.000Z',
    );
    liveFromRoster([`u:${successor.userId}`, `u:${hostUserId}`]);
    await host.onParticipantJoined(meetingId, originalHostId);

    expect(participants.get(originalHostId)?.role).toBe('host');
    expect(participants.get(successor.id)?.role).toBe('co_host');
    expect(meeting.hostUserId).toBe(hostUserId);
    expect(await host.userCanModerate(meeting, hostUserId!)).toBe(true);
  });
});

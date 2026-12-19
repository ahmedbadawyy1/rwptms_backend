/**
 * Host transfer integration: host leaves → successor → original host returns.
 *
 * Uses live Redis (REDIS_URL or redis://localhost:6379), the same pattern as
 * meeting-host.service.spec.ts. Postgres and LiveKit are documented mocks:
 * in-memory meeting/participant maps plus stubbed LiveKit grant/list/broadcast.
 */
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
import { Meeting, MeetingParticipant } from '../src/entities';
import {
  MEETING_HOST_GRACE_INDEX,
  MeetingHostService,
  meetingHostGraceKey,
  meetingHostHashKey,
  meetingHostTransferLockKey,
} from '../src/services/meeting-host.service';
import { MeetingSessionService } from '../src/services/meeting-session.service';
import { RedisService } from '../src/services/redis.service';

const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const updateGrant = updateLivekitParticipantGrant as jest.MockedFunction<
  typeof updateLivekitParticipantGrant
>;

describe('host transfer integration', () => {
  const meetings = new Map<string, Meeting>();
  const participants = new Map<string, MeetingParticipant>();
  const meetingIds: string[] = [];
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let host: MeetingHostService;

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
    findOne: jest.fn(
      async ({
        where,
      }: {
        where: { id?: string; meetingId?: string; role?: string; userId?: string };
      }) => {
        return (
          [...participants.values()].find((row) => {
            if (where.id && row.id !== where.id) return false;
            if (where.meetingId && row.meetingId !== where.meetingId) {
              return false;
            }
            if (where.role && row.role !== where.role) return false;
            if (where.userId && row.userId !== where.userId) return false;
            return true;
          }) ?? null
        );
      },
    ),
    find: jest.fn(
      async ({
        where,
      }: {
        where: { meetingId?: string; role?: string };
      }) => {
        return [...participants.values()].filter((row) => {
          if (where.meetingId && row.meetingId !== where.meetingId) return false;
          if (where.role && row.role !== where.role) return false;
          return true;
        });
      },
    ),
    save: jest.fn(async (row: MeetingParticipant) => {
      participants.set(row.id, row);
      return row;
    }),
  };

  beforeAll(() => {
    redis = new RedisService({
      get: (key: string) =>
        key === 'REDIS_URL'
          ? process.env.REDIS_URL ?? 'redis://localhost:6379'
          : undefined,
    } as ConfigService);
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
      {
        get: (key: string) =>
          key === 'REDIS_URL'
            ? process.env.REDIS_URL ?? 'redis://localhost:6379'
            : undefined,
      } as ConfigService,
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

  it('host leaves, successor is assigned, original host returns', async () => {
    const meetingId = randomUUID();
    meetingIds.push(meetingId);
    const hostUserId = randomUUID();
    const originalHostId = randomUUID();
    const successorUserId = randomUUID();
    const successorId = randomUUID();
    const meeting = {
      id: meetingId,
      organizationId: randomUUID(),
      hostUserId,
      organizerIdentityId: null,
      livekitRoom: `rwptms-meeting-${meetingId}`,
      status: 'live',
    } as Meeting;
    meetings.set(meetingId, meeting);

    const original = {
      id: originalHostId,
      meetingId,
      userId: hostUserId,
      role: 'host',
      displayName: 'Original',
      identityType: 'TASKIO_USER',
      joinedAt: new Date('2026-01-01T00:00:00.000Z'),
    } as MeetingParticipant;
    const successor = {
      id: successorId,
      meetingId,
      userId: successorUserId,
      role: 'attendee',
      displayName: 'Successor',
      identityType: 'TASKIO_USER',
      joinedAt: new Date('2026-01-01T00:01:00.000Z'),
    } as MeetingParticipant;
    participants.set(original.id, original);
    participants.set(successor.id, successor);

    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: original.id,
      userId: original.userId,
      displayName: original.displayName ?? 'Original',
      identity: `u:${hostUserId}`,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: successor.id,
      userId: successor.userId,
      displayName: successor.displayName ?? 'Successor',
      identity: `u:${successorUserId}`,
      joinedAt: '2026-01-01T00:01:00.000Z',
    });

    listLivekit.mockResolvedValue([
      { identity: `u:${hostUserId}` },
      { identity: `u:${successorUserId}` },
    ]);
    await host.handleHostLeft(meetingId, originalHostId);
    expect(await redis.exists(meetingHostGraceKey(meetingId))).toBe(true);

    await sessions.purge(meetingId);
    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: successor.id,
      userId: successor.userId,
      displayName: successor.displayName ?? 'Successor',
      identity: `u:${successorUserId}`,
      joinedAt: '2026-01-01T00:01:00.000Z',
    });
    listLivekit.mockResolvedValue([{ identity: `u:${successorUserId}` }]);
    await redis.del(meetingHostGraceKey(meetingId));
    await host.sweepExpiredHostGrace();

    expect(participants.get(successorId)?.role).toBe('host');
    expect(participants.get(originalHostId)?.role).toBe('attendee');
    expect(meeting.hostUserId).toBe(successorUserId);

    await sessions.addParticipant(meeting.id, meeting.organizationId, {
      participantId: original.id,
      userId: original.userId,
      displayName: original.displayName ?? 'Original',
      identity: `u:${hostUserId}`,
      joinedAt: '2026-01-01T00:20:00.000Z',
    });
    listLivekit.mockResolvedValue([
      { identity: `u:${successorUserId}` },
      { identity: `u:${hostUserId}` },
    ]);
    await host.onParticipantJoined(meetingId, originalHostId);

    expect(participants.get(originalHostId)?.role).toBe('host');
    expect(participants.get(successorId)?.role).toBe('co_host');
    expect(meeting.hostUserId).toBe(hostUserId);
    expect(await host.userCanModerate(meeting, hostUserId)).toBe(true);
  });
});

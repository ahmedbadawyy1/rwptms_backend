jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
    muteLivekitPublishedTrack: jest.fn().mockResolvedValue(undefined),
    mergeLivekitRoomMetadata: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    updateLivekitParticipantPermissions: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import {
  MEETING_CONTROL_TYPES,
  mergeLivekitRoomMetadata,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { RedisService } from './redis.service';
import {
  MeetingScreenShareService,
  meetingPresenterKey,
} from './meeting-screen-share.service';
import { CLAIM_PRESENTER_LUA } from './meeting-screen-share.lua';

const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const mergeMetadata = mergeLivekitRoomMetadata as jest.MockedFunction<
  typeof mergeLivekitRoomMetadata
>;

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

describe('MeetingScreenShareService lock', () => {
  let redis: RedisService;
  let service: MeetingScreenShareService;
  const meetingIds: string[] = [];

  const meetingRepo = { findOne: jest.fn(), save: jest.fn(async (row) => row) };
  const participantRepo = { findOne: jest.fn() };
  const sessionService = {
    listParticipants: jest.fn(),
    getDeviceBySessionId: jest.fn(),
    getModerationState: jest.fn().mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    }),
  };
  const hostService = {
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    userCanModerate: jest.fn().mockResolvedValue(false),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(false),
    getHostState: jest.fn().mockResolvedValue(null),
  };

  const meeting = {
    id: '',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-lock',
    status: 'live',
    settings: { screenSharePolicy: 'everyone', allowScreenShareTakeover: true },
    hostSecretHash: null,
  } as Meeting;

  function participant(id: string, role: MeetingParticipant['role']): MeetingParticipant {
    return {
      id,
      meetingId: meeting.id,
      role,
      userId: `user-${id}`,
      identityType: 'TASKIO_USER',
      displayName: role,
      taskioIdentityId: null,
    } as MeetingParticipant;
  }

  beforeAll(() => {
    redis = redisService();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    meeting.id = randomUUID();
    meeting.livekitRoom = `rwptms-meeting-${meeting.id.slice(0, 8)}`;
    meeting.settings = {
      screenSharePolicy: 'everyone',
      allowScreenShareTakeover: true,
    };
    meetingIds.push(meeting.id);
    meetingRepo.findOne.mockResolvedValue(meeting);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    });
    hostService.isActiveHostParticipant.mockImplementation(
      async (_meetingId: string, participantId: string) => {
        const row = await participantRepo.findOne({
          where: { id: participantId },
        });
        return row?.role === 'host';
      },
    );
    service = new MeetingScreenShareService(
      {
        get: () => undefined,
      } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      redis,
      sessionService as never,
      hostService as never,
    );
  });

  afterEach(async () => {
    await Promise.all(
      meetingIds.splice(0).map((id) => redis.del(meetingPresenterKey(id))),
    );
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function seat(row: MeetingParticipant, identity: string) {
    participantRepo.findOne.mockImplementation(async (opts: { where: Record<string, string> }) => {
      if (opts.where.id && opts.where.id !== row.id) return null;
      if (opts.where.userId && opts.where.userId !== row.userId) return null;
      return row;
    });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: row.id,
        userId: row.userId,
        displayName: row.displayName,
        identity,
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    sessionService.getDeviceBySessionId.mockResolvedValue({
      sessionId: 'session-1',
      participantId: row.id,
      userId: row.userId,
      identity,
    });
  }

  it('lets exactly one of two simultaneous claims succeed', async () => {
    const key = meetingPresenterKey(meeting.id);
    const [first, second] = await Promise.all([
      redis.eval(CLAIM_PRESENTER_LUA, [key], ['user-a', '0', '0', 60]),
      redis.eval(CLAIM_PRESENTER_LUA, [key], ['user-b', '0', '0', 60]),
    ]);
    const statuses = [first, second].map((row) =>
      String((row as string[])[0]),
    );
    expect(statuses.filter((s) => s === 'claimed')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'busy')).toHaveLength(1);
    const holder = await redis.get(key);
    expect(['user-a', 'user-b']).toContain(holder);
  });

  it('returns SCREEN_SHARE_BUSY when a second participant claims', async () => {
    const a = participant(randomUUID(), 'attendee');
    const b = participant(randomUUID(), 'attendee');
    seat(a, `u:${a.userId}`);
    await service.claim({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: a.userId!,
      sessionId: 'session-1',
    });

    seat(b, `u:${b.userId}`);
    await expect(
      service.claim({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: b.userId!,
        sessionId: 'session-1',
      }),
    ).rejects.toMatchObject({
      error: expect.objectContaining({ code: 'SCREEN_SHARE_BUSY' }),
    });
  });

  it('lets the host take over and stop the previous presenter', async () => {
    const guest = participant(randomUUID(), 'attendee');
    const host = participant(randomUUID(), 'host');
    seat(guest, `u:${guest.userId}`);
    await service.claim({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: guest.userId!,
      sessionId: 'session-1',
    });
    sendRoomData.mockClear();
    mergeMetadata.mockClear();

    seat(host, `u:${host.userId}`);
    hostService.userCanModerate.mockResolvedValue(true);
    const result = await service.claim({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: host.userId!,
      sessionId: 'session-1',
    });

    expect(result.status).toBe('takeover');
    expect(result.activePresenterIdentity).toBe(`u:${host.userId}`);
    expect(await redis.get(meetingPresenterKey(meeting.id))).toBe(
      `u:${host.userId}`,
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.SCREEN_SHARE_STOP,
      }),
      'meeting.control',
      [`u:${guest.userId}`],
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.PRESENTER_CHANGED,
        activePresenterIdentity: `u:${host.userId}`,
      }),
      'meeting.control',
    );
    expect(mergeMetadata).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      { activePresenterIdentity: `u:${host.userId}` },
    );
  });

  it('releases the lock when the presenter leaves', async () => {
    const guest = participant(randomUUID(), 'attendee');
    seat(guest, `u:${guest.userId}`);
    await service.claim({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: guest.userId!,
      sessionId: 'session-1',
    });

    await service.onPresenterLeft(meeting, `u:${guest.userId}`);
    expect(await redis.get(meetingPresenterKey(meeting.id))).toBeNull();
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.PRESENTER_CHANGED,
        activePresenterIdentity: null,
      }),
      'meeting.control',
    );
  });

  it('forbids host_only participants from claiming', async () => {
    meeting.settings = { screenSharePolicy: 'host_only' };
    const guest = participant(randomUUID(), 'attendee');
    seat(guest, `u:${guest.userId}`);
    await expect(
      service.claim({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: guest.userId!,
        sessionId: 'session-1',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });
});

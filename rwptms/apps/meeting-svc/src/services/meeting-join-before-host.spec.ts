jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    generateLivekitToken: jest.fn().mockResolvedValue('lk-token'),
    livekitRoomExists: jest.fn().mockResolvedValue(true),
    ensureLivekitRoom: jest.fn().mockResolvedValue(undefined),
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    deleteLivekitRoom: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { of } from 'rxjs';
import {
  deleteLivekitRoom,
  generateLivekitToken,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import {
  MeetingService,
  meetingJoinBeforeHostKey,
} from './meeting.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const deleteRoom = deleteLivekitRoom as jest.MockedFunction<
  typeof deleteLivekitRoom
>;

describe('Join-before-host and Meet host lock/end', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    joinToken: 'join-token',
    title: 'Standup',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: {
      maxParticipants: 20,
      muteOnEntry: false,
      locked: false,
      joinBeforeHost: false,
    },
    passcodeEnabled: false,
    hostUserId: 'user-host',
    organizerIdentityId: 'ident-host',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  } as Meeting;

  const attendee = {
    id: 'part-attendee',
    meetingId: meeting.id,
    userId: 'user-1',
    identityType: 'WORKSPACE_USER',
    displayName: 'Ada',
    email: 'ada@example.com',
    role: 'attendee',
    leftAt: null,
  } as MeetingParticipant;

  const host = {
    ...attendee,
    id: 'part-host',
    userId: 'user-host',
    taskioIdentityId: 'ident-host',
    displayName: 'Host',
    role: 'host',
  } as MeetingParticipant;

  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const participantRepo = {
    findOne: jest.fn(),
    create: jest.fn((row: MeetingParticipant) => row),
    save: jest.fn(async (row: MeetingParticipant) => row),
  };
  const sessionService = {
    getDevicesForUser: jest.fn().mockResolvedValue([]),
    pruneStaleDevices: jest.fn().mockResolvedValue([]),
    get: jest.fn().mockResolvedValue({ devices: {}, participants: {} }),
    listParticipants: jest.fn().mockResolvedValue([]),
    getModerationState: jest.fn().mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    }),
    activePeopleCount: jest.fn().mockResolvedValue(0),
    addParticipant: jest.fn(),
    upsertDeviceSession: jest.fn(),
    markEnded: jest.fn().mockResolvedValue({
      hasLiveDoc: false,
      chat: [],
      hasWhiteboard: false,
      purgeAt: null,
    }),
  };
  const orgMeetPolicyService = {
    getEffective: jest.fn().mockResolvedValue({
      meetEnabled: { enabled: true },
    }),
    assertMemberMeetEnabled: jest.fn(),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(false),
    userIsActiveHost: jest.fn().mockResolvedValue(false),
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(true),
    taskioIdentityIsActiveHost: jest.fn().mockResolvedValue(true),
    onParticipantJoined: jest.fn(),
    cancelGraceForMeeting: jest.fn(),
  };
  const redisSets = new Map<string, Set<string>>();
  const redis = {
    get: jest.fn(),
    set: jest.fn().mockResolvedValue(undefined),
    exists: jest.fn().mockResolvedValue(false),
    sismember: jest.fn().mockResolvedValue(false),
    sadd: jest.fn(async (key: string, ...members: string[]) => {
      const set = redisSets.get(key) ?? new Set<string>();
      for (const member of members) set.add(member);
      redisSets.set(key, set);
    }),
    smembers: jest.fn(async (key: string) => [...(redisSets.get(key) ?? [])]),
    del: jest.fn(async (key: string) => {
      redisSets.delete(key);
    }),
    expireMany: jest.fn().mockResolvedValue(undefined),
  };
  const banService = {
    isAnyKeyBanned: jest.fn().mockResolvedValue(false),
    assertNotBanned: jest.fn().mockResolvedValue(undefined),
  };
  const recording = { stopActiveForMeeting: jest.fn() };
  const attachments = { onMeetingEnded: jest.fn().mockResolvedValue(undefined) };
  const billingClient = { send: jest.fn().mockReturnValue(of(true)) };
  const eventClient = { emit: jest.fn() };

  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    redisSets.clear();
    mintToken.mockResolvedValue('lk-token');
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings },
    });
    participantRepo.findOne.mockImplementation(async (opts: { where: { id?: string; userId?: string; meetingId?: string } }) => {
      if (opts.where.id === host.id) return { ...host };
      if (opts.where.userId === 'user-host') return { ...host };
      return { ...attendee };
    });
    sessionService.listParticipants.mockResolvedValue([]);
    hostService.userCanModerate.mockResolvedValue(false);
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    hostService.taskioIdentityCanModerate.mockResolvedValue(true);
    hostService.taskioIdentityIsActiveHost.mockResolvedValue(true);

    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      eventClient as never,
      billingClient as never,
      sessionService as never,
      attachments as never,
      recording as never,
      orgMeetPolicyService as never,
      {} as never,
      {} as never,
      hostService as never,
      redis as never,
      banService as never,
    );
    jest
      .spyOn(service as never, 'reconcileStaleDevices')
      .mockResolvedValue(undefined as never);
    jest
      .spyOn(service as never, 'resolveUserDisplay')
      .mockResolvedValue({ displayName: 'Ada', email: 'ada@example.com' } as never);
    jest.spyOn(service as never, 'countInMeeting').mockResolvedValue(0 as never);
    jest
      .spyOn(service as never, 'ensureLivekitRoomForJoin')
      .mockResolvedValue(undefined as never);
    jest
      .spyOn(service as never, 'issueRefreshSecret')
      .mockResolvedValue('session-secret' as never);
  });

  it('holds a non-host joiner when joinBeforeHost is false and no host is present', async () => {
    const result = await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'waiting_for_host',
        meetingId: meeting.id,
        participantId: attendee.id,
      }),
    );
    expect(mintToken).not.toHaveBeenCalled();
    expect(redis.sadd).toHaveBeenCalledWith(
      meetingJoinBeforeHostKey(meeting.id),
      attendee.id,
    );
  });

  it('admits held joiners after a host joins', async () => {
    await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
    );

    participantRepo.findOne.mockImplementation(async (opts: { where: { id?: string; userId?: string } }) => {
      if (opts.where.id === host.id || opts.where.userId === 'user-host') {
        return { ...host };
      }
      return { ...attendee };
    });
    hostService.userCanModerate.mockResolvedValue(true);
    hostService.isActiveHostParticipant.mockResolvedValue(true);
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: host.id,
        userId: host.userId,
        displayName: 'Host',
        identity: 'u:user-host',
        joinedAt: new Date().toISOString(),
      },
    ]);
    jest
      .spyOn(service as never, 'resolveUserDisplay')
      .mockResolvedValue({ displayName: 'Host', email: 'host@example.com' } as never);

    await service.joinAuthenticated(
      meeting.id,
      'user-host',
      meeting.organizationId,
    );

    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.join_before_host.admitted',
        participantIds: [attendee.id],
      }),
    );

    hostService.userCanModerate.mockResolvedValue(false);
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    const admitted = await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
    );
    expect(admitted.livekitToken).toBe('lk-token');
  });

  it('still blocks new joins with MEETING_LOCKED', async () => {
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings, locked: true, joinBeforeHost: true },
    });

    await expect(
      service.joinAuthenticated(meeting.id, 'user-1', meeting.organizationId),
    ).rejects.toBeInstanceOf(RpcException);
    try {
      await service.joinAuthenticated(meeting.id, 'user-1', meeting.organizationId);
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'MEETING_LOCKED' }),
      );
    }
  });

  it('lets a Meet JWT host lock, unlock, and end the meeting', async () => {
    const locked = await service.lockMeeting(
      meeting.id,
      undefined,
      undefined,
      undefined,
      'ident-host',
    );
    expect(locked.settings).toEqual(expect.objectContaining({ locked: true }));
    expect(hostService.taskioIdentityCanModerate).toHaveBeenCalled();

    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings, locked: true },
      createdAt: meeting.createdAt,
      updatedAt: meeting.updatedAt,
    });
    const unlocked = await service.unlockMeeting(
      meeting.id,
      undefined,
      undefined,
      undefined,
      'ident-host',
    );
    expect(unlocked.settings).toEqual(expect.objectContaining({ locked: false }));

    const ended = await service.end(
      meeting.id,
      undefined,
      undefined,
      undefined,
      'ident-host',
    );
    expect(ended).toEqual({ success: true });
    expect(hostService.taskioIdentityIsActiveHost).toHaveBeenCalled();
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({ type: 'meeting.ended' }),
    );
    expect(deleteRoom).toHaveBeenCalled();
    expect(sendRoomData.mock.invocationCallOrder.at(-1)).toBeLessThan(
      deleteRoom.mock.invocationCallOrder[0],
    );
  });

  it('forbids a Meet co-host from ending the meeting', async () => {
    hostService.taskioIdentityIsActiveHost.mockResolvedValue(false);
    await expect(
      service.end(meeting.id, undefined, undefined, undefined, 'ident-cohost'),
    ).rejects.toBeInstanceOf(RpcException);
    expect(deleteRoom).not.toHaveBeenCalled();
  });
});

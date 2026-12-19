jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    listLivekitParticipants: jest.fn(),
    removeLivekitParticipant: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  listLivekitParticipants,
  removeLivekitParticipant,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { hashHostSecret } from '../utils/host-secret.util';
import { MeetingModerationService } from './meeting-moderation.service';
import {
  additionalLivekitIdentity,
  primaryLivekitIdentity,
} from './meeting-session.service';

const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const removeLivekit = removeLivekitParticipant as jest.MockedFunction<
  typeof removeLivekitParticipant
>;

describe('MeetingModerationService kick', () => {
  const meetingId = '11111111-1111-4111-8111-111111111111';
  const hostParticipantId = '22222222-2222-4222-8222-222222222222';
  const targetParticipantId = '33333333-3333-4333-8333-333333333333';
  const coHostParticipantId = '44444444-4444-4444-8444-444444444444';
  const targetUserId = 'user-target';
  const primary = primaryLivekitIdentity(targetUserId);
  const secondary = additionalLivekitIdentity(targetUserId, 'session-2');

  const meeting = {
    id: meetingId,
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-kick',
    hostUserId: 'user-host',
    hostSecretHash: hashHostSecret('host-secret'),
    organizerIdentityId: 'id-host',
    status: 'live',
  } as Meeting;

  const hostRow = {
    id: hostParticipantId,
    meetingId,
    userId: 'user-host',
    taskioIdentityId: 'id-host',
    role: 'host',
    identityType: 'WORKSPACE_USER',
    email: 'host@example.com',
  } as MeetingParticipant;

  const targetRow = {
    id: targetParticipantId,
    meetingId,
    userId: targetUserId,
    taskioIdentityId: 'id-target',
    role: 'attendee',
    identityType: 'WORKSPACE_USER',
    email: 'ada@example.com',
    leftAt: null,
    lifecycleStatus: 'joined',
  } as MeetingParticipant;

  const coHostRow = {
    id: coHostParticipantId,
    meetingId,
    userId: 'user-cohost',
    taskioIdentityId: 'id-cohost',
    role: 'co_host',
    identityType: 'WORKSPACE_USER',
    email: 'cohost@example.com',
  } as MeetingParticipant;

  const callOrder: string[] = [];
  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(async (row: MeetingParticipant) => row),
  };
  const moderationRepo = {
    save: jest.fn(),
    create: jest.fn((row) => row),
  };
  const sessionService = {
    listParticipants: jest.fn(),
    get: jest.fn(),
    getDevicesForUser: jest.fn(),
    removeDevicesForUser: jest.fn().mockResolvedValue(undefined),
    removeParticipant: jest.fn().mockResolvedValue(undefined),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(true),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(true),
    isActiveHostParticipant: jest.fn(async (_meetingId: string, id: string) =>
      id === hostParticipantId,
    ),
  };
  const banService = {
    banParticipant: jest.fn().mockResolvedValue({ id: 'ban-1' }),
    listActive: jest.fn().mockResolvedValue([]),
    serialize: jest.fn(),
    unban: jest.fn(),
  };

  let service: MeetingModerationService;

  beforeEach(() => {
    jest.clearAllMocks();
    callOrder.length = 0;
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockImplementation(
      async (query: { where: Record<string, unknown> }) => {
        const where = query.where;
        if (where.id === targetParticipantId) return { ...targetRow };
        if (where.id === hostParticipantId) return { ...hostRow };
        if (where.id === coHostParticipantId) return { ...coHostRow };
        if (where.userId === 'user-host') return { ...hostRow };
        if (where.userId === 'user-cohost') return { ...coHostRow };
        if (where.userId === targetUserId) return { ...targetRow };
        if (where.taskioIdentityId === 'id-host') return { ...hostRow };
        if (where.taskioIdentityId === 'id-cohost') return { ...coHostRow };
        return null;
      },
    );
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: targetParticipantId,
        userId: targetUserId,
        identity: primary,
        displayName: 'Ada',
      },
    ]);
    sessionService.get.mockResolvedValue({
      devices: {
        'session-1': {
          sessionId: 'session-1',
          participantId: targetParticipantId,
          userId: targetUserId,
          identity: primary,
        },
        'session-2': {
          sessionId: 'session-2',
          participantId: targetParticipantId,
          userId: targetUserId,
          identity: secondary,
        },
      },
    });
    sessionService.getDevicesForUser.mockResolvedValue([
      { identity: primary },
      { identity: secondary },
    ]);
    listLivekit.mockResolvedValue([
      { identity: primary, metadata: JSON.stringify({ participantId: targetParticipantId, userId: targetUserId }) },
      { identity: secondary, metadata: JSON.stringify({ participantId: targetParticipantId, userId: targetUserId }) },
    ] as never);
    sendRoomData.mockImplementation(async () => {
      callOrder.push('notify');
    });
    removeLivekit.mockImplementation(async (_cfg, _room, identity) => {
      callOrder.push(`remove:${identity}`);
    });
    banService.banParticipant.mockImplementation(async () => {
      callOrder.push('ban');
      return { id: 'ban-1' };
    });
    service = new MeetingModerationService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      moderationRepo as never,
      sessionService as never,
      hostService as never,
      banService as never,
    );
  });

  it('sends a RELIABLE kicked notice to every identity before removing LiveKit participants', async () => {
    await service.kickParticipant(meetingId, 'org-1', 'user-host', targetParticipantId);

    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.PARTICIPANT_KICKED,
        meetingId,
        participantId: targetParticipantId,
        ban: false,
        banned: false,
      }),
      MEETING_CONTROL_TOPIC,
      expect.arrayContaining([primary, secondary]),
    );
    expect(callOrder[0]).toBe('notify');
    expect(callOrder.slice(1).sort()).toEqual(
      [`remove:${primary}`, `remove:${secondary}`].sort(),
    );
    expect(removeLivekit).toHaveBeenCalledTimes(2);
    expect(sessionService.removeDevicesForUser).toHaveBeenCalledWith(
      meetingId,
      targetUserId,
    );
  });

  it('disconnects primary and secondary devices of the kicked user', async () => {
    await service.kickParticipant(meetingId, 'org-1', 'user-host', targetParticipantId);

    expect(removeLivekit.mock.calls.map((call) => call[2]).sort()).toEqual(
      [primary, secondary].sort(),
    );
  });

  it('records a ban after notifying and before disconnecting', async () => {
    const result = await service.kickParticipant(
      meetingId,
      'org-1',
      'user-host',
      targetParticipantId,
      { ban: true },
    );

    expect(result).toEqual({ success: true, ban: true, banId: 'ban-1' });
    expect(callOrder[0]).toBe('notify');
    expect(callOrder[1]).toBe('ban');
    expect(callOrder.slice(2).every((step) => step.startsWith('remove:'))).toBe(
      true,
    );
    expect(banService.banParticipant).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId,
        participant: expect.objectContaining({ id: targetParticipantId }),
        identities: expect.arrayContaining([primary, secondary]),
      }),
    );
  });

  it('lets a co-host kick an attendee but not the host or another co-host', async () => {
    await service.kickParticipant(
      meetingId,
      'org-1',
      'user-cohost',
      targetParticipantId,
    );
    expect(removeLivekit).toHaveBeenCalled();

    await expect(
      service.kickParticipant(meetingId, 'org-1', 'user-cohost', hostParticipantId),
    ).rejects.toBeInstanceOf(RpcException);

    participantRepo.findOne.mockImplementation(
      async (query: { where: Record<string, unknown> }) => {
        const where = query.where;
        if (where.id === coHostParticipantId) return { ...coHostRow };
        if (where.userId === 'user-cohost') return { ...coHostRow };
        return null;
      },
    );
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    await expect(
      service.kickParticipant(
        meetingId,
        'org-1',
        'user-cohost',
        coHostParticipantId,
      ),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('lets the host kick a co-host', async () => {
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: coHostParticipantId,
        userId: 'user-cohost',
        identity: primaryLivekitIdentity('user-cohost'),
        displayName: 'Co',
      },
    ]);
    sessionService.get.mockResolvedValue({ devices: {} });
    sessionService.getDevicesForUser.mockResolvedValue([
      { identity: primaryLivekitIdentity('user-cohost') },
    ]);
    listLivekit.mockResolvedValue([
      { identity: primaryLivekitIdentity('user-cohost') },
    ] as never);

    await service.kickParticipant(
      meetingId,
      'org-1',
      'user-host',
      coHostParticipantId,
    );
    expect(removeLivekit).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      primaryLivekitIdentity('user-cohost'),
    );
  });

  it('refuses to kick the host even when the actor is the host', async () => {
    try {
      await service.kickParticipant(
        meetingId,
        'org-1',
        'user-host',
        hostParticipantId,
      );
      throw new Error('expected kick to fail');
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'FORBIDDEN' }),
      );
    }
    expect(sendRoomData).not.toHaveBeenCalled();
    expect(removeLivekit).not.toHaveBeenCalled();
  });

  it('allows a public hostSecret host to kick', async () => {
    await service.kickParticipant(meetingId, undefined, undefined, targetParticipantId, {
      hostSecret: 'host-secret',
    });
    expect(sendRoomData).toHaveBeenCalled();
    expect(removeLivekit).toHaveBeenCalled();
  });

  it('allows a Meet JWT host to kick', async () => {
    await service.kickParticipant(meetingId, undefined, undefined, targetParticipantId, {
      taskioIdentityId: 'id-host',
    });
    expect(hostService.taskioIdentityCanModerate).toHaveBeenCalled();
    expect(removeLivekit).toHaveBeenCalled();
  });
});

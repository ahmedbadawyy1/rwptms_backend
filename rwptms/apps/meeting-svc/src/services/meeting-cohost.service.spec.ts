jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    updateLivekitParticipantGrant: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  sendLivekitRoomData,
  updateLivekitParticipantGrant,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { hashHostSecret } from '../utils/host-secret.util';
import { MeetingCohostService } from './meeting-cohost.service';
import {
  additionalLivekitIdentity,
  primaryLivekitIdentity,
} from './meeting-session.service';

const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const updateGrant = updateLivekitParticipantGrant as jest.MockedFunction<
  typeof updateLivekitParticipantGrant
>;

describe('MeetingCohostService', () => {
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
    livekitRoom: 'rwptms-meeting-cohost',
    hostUserId: 'user-host',
    hostSecretHash: hashHostSecret('host-secret-value'),
    organizerIdentityId: 'id-host',
    status: 'live',
    settings: { screenSharePolicy: 'everyone' },
  } as Meeting;

  const hostRow = {
    id: hostParticipantId,
    meetingId,
    userId: 'user-host',
    taskioIdentityId: 'id-host',
    role: 'host',
    identityType: 'WORKSPACE_USER',
  } as MeetingParticipant;

  const targetRow = {
    id: targetParticipantId,
    meetingId,
    userId: targetUserId,
    taskioIdentityId: 'id-target',
    role: 'attendee',
    identityType: 'WORKSPACE_USER',
    displayName: 'Ada',
  } as MeetingParticipant;

  const coHostRow = {
    id: coHostParticipantId,
    meetingId,
    userId: 'user-cohost',
    taskioIdentityId: 'id-cohost',
    role: 'co_host',
    identityType: 'WORKSPACE_USER',
    displayName: 'Co',
  } as MeetingParticipant;

  const participants = new Map<string, MeetingParticipant>();
  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: MeetingParticipant) => {
      participants.set(row.id, { ...row });
      return row;
    }),
  };
  const sessionService = {
    listParticipants: jest.fn(),
    getDevicesForUser: jest.fn(),
    getModerationState: jest.fn().mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    }),
  };
  const hostService = {
    isActiveHostParticipant: jest.fn(
      async (_id: string, participantId: string) =>
        participantId === hostParticipantId,
    ),
    userIsActiveHost: jest.fn(
      async (_meeting: Meeting, userId: string) => userId === 'user-host',
    ),
    taskioIdentityIsActiveHost: jest.fn(
      async (_meeting: Meeting, identityId: string) => identityId === 'id-host',
    ),
    getOrEnsureHostState: jest.fn().mockResolvedValue({
      activeHostParticipantId: hostParticipantId,
      originalHostParticipantId: hostParticipantId,
      coHostParticipantIds: [],
      hostGraceUntil: null,
      version: 1,
    }),
    setCoHostParticipantIds: jest.fn().mockResolvedValue({}),
  };

  let service: MeetingCohostService;

  beforeEach(() => {
    jest.clearAllMocks();
    participants.clear();
    participants.set(hostParticipantId, { ...hostRow });
    participants.set(targetParticipantId, { ...targetRow });
    participants.set(coHostParticipantId, { ...coHostRow });
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockImplementation(
      async ({ where }: { where: { id?: string; meetingId?: string } }) => {
        const row = where.id ? participants.get(where.id) : null;
        return row ? { ...row } : null;
      },
    );
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: targetParticipantId,
        userId: targetUserId,
        identity: primary,
      },
    ]);
    sessionService.getDevicesForUser.mockResolvedValue([
      { identity: primary },
      { identity: secondary },
    ]);
    hostService.getOrEnsureHostState.mockResolvedValue({
      activeHostParticipantId: hostParticipantId,
      originalHostParticipantId: hostParticipantId,
      coHostParticipantIds: [],
      hostGraceUntil: null,
      version: 1,
    });
    service = new MeetingCohostService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      sessionService as never,
      hostService as never,
    );
  });

  it('lets the host promote a participant and grants roomAdmin on every device', async () => {
    const result = await service.promote(meetingId, targetParticipantId, {
      orgId: 'org-1',
      userId: 'user-host',
    });

    expect(result.role).toBe('co_host');
    expect(participants.get(targetParticipantId)?.role).toBe('co_host');
    expect(hostService.setCoHostParticipantIds).toHaveBeenCalledWith(
      meetingId,
      [targetParticipantId],
    );
    expect(updateGrant).toHaveBeenCalledTimes(2);
    expect(updateGrant).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      primary,
      expect.objectContaining({
        roomAdmin: true,
        metadata: expect.stringContaining('"role":"co_host"'),
      }),
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.ROLE_CHANGED,
        participantId: targetParticipantId,
        role: 'co_host',
      }),
      MEETING_CONTROL_TOPIC,
    );
  });

  it('lets the host demote a co-host and clears roomAdmin', async () => {
    hostService.getOrEnsureHostState.mockResolvedValue({
      activeHostParticipantId: hostParticipantId,
      originalHostParticipantId: hostParticipantId,
      coHostParticipantIds: [coHostParticipantId],
      hostGraceUntil: null,
      version: 1,
    });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: coHostParticipantId,
        userId: 'user-cohost',
        identity: primaryLivekitIdentity('user-cohost'),
      },
    ]);
    sessionService.getDevicesForUser.mockResolvedValue([
      { identity: primaryLivekitIdentity('user-cohost') },
    ]);

    const result = await service.demote(meetingId, coHostParticipantId, {
      orgId: 'org-1',
      userId: 'user-host',
    });

    expect(result.role).toBe('attendee');
    expect(hostService.setCoHostParticipantIds).toHaveBeenCalledWith(
      meetingId,
      [],
    );
    expect(updateGrant).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      primaryLivekitIdentity('user-cohost'),
      expect.objectContaining({
        roomAdmin: false,
        metadata: expect.stringContaining('"role":"attendee"'),
      }),
    );
  });

  it('rejects promote and demote from a co-host or attendee', async () => {
    await expect(
      service.promote(meetingId, targetParticipantId, {
        orgId: 'org-1',
        userId: 'user-cohost',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    await expect(
      service.demote(meetingId, coHostParticipantId, {
        orgId: 'org-1',
        userId: 'user-target',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.promote(meetingId, targetParticipantId, {
        orgId: 'org-1',
        userId: 'user-cohost',
      });
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'FORBIDDEN' }),
      );
    }
  });

  it('allows hostSecret and Meet JWT hosts to promote', async () => {
    await service.promote(meetingId, targetParticipantId, {
      hostSecret: 'host-secret-value',
    });
    participants.set(targetParticipantId, { ...targetRow });
    await service.promote(meetingId, targetParticipantId, {
      taskioIdentityId: 'id-host',
    });
    expect(hostService.taskioIdentityIsActiveHost).toHaveBeenCalled();
  });
});

jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    generateLivekitToken: jest.fn().mockResolvedValue('lk-token'),
    livekitRoomExists: jest.fn().mockResolvedValue(true),
    ensureLivekitRoom: jest.fn().mockResolvedValue(undefined),
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { generateLivekitToken } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { hashHostSecret } from '../utils/host-secret.util';
import { MeetingService } from './meeting.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;

describe('MeetingService ban enforcement', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    joinToken: 'join-token',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: { maxParticipants: 20 },
    passcodeEnabled: false,
    hostSecretHash: hashHostSecret('host-secret'),
  } as Meeting;

  const participant = {
    id: 'part-guest',
    meetingId: meeting.id,
    userId: null,
    taskioIdentityId: null,
    identityType: 'GUEST',
    displayName: 'Ada',
    email: 'ada@example.com',
    role: 'attendee',
    leftAt: null,
  } as MeetingParticipant;

  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const participantRepo = {
    findOne: jest.fn(),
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
  };
  const orgMeetPolicyService = {
    getEffective: jest.fn().mockResolvedValue({
      meetEnabled: { enabled: true },
      allowOpenLinksWithoutPasscode: { enabled: true },
      allowPublicGuestJoin: { enabled: true },
    }),
    assertMemberMeetEnabled: jest.fn(),
    assertGuestJoinAllowed: jest.fn(),
  };
  const identityService = {
    findOrCreateParticipant: jest.fn(),
    shouldUseWaitingRoom: jest.fn().mockReturnValue(false),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(false),
    isActiveHostParticipant: jest.fn().mockResolvedValue(true),
    getHostState: jest.fn().mockResolvedValue({
      originalHostParticipantId: 'part-host',
    }),
    onParticipantJoined: jest.fn(),
  };
  const redis = {
    get: jest.fn(),
    set: jest.fn(),
    sismember: jest.fn().mockResolvedValue(false),
  };
  const banService = {
    isAnyKeyBanned: jest.fn(),
    assertNotBanned: jest.fn(),
  };

  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mintToken.mockResolvedValue('lk-token');
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockResolvedValue({ ...participant });
    identityService.findOrCreateParticipant.mockResolvedValue({ ...participant });
    banService.isAnyKeyBanned.mockResolvedValue(false);
    banService.assertNotBanned.mockResolvedValue(undefined);
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      {} as never,
      {} as never,
      sessionService as never,
      {} as never,
      {} as never,
      orgMeetPolicyService as never,
      {} as never,
      identityService as never,
      hostService as never,
      redis as never,
      banService as never,
    );
    jest
      .spyOn(service as never, 'resolveOccurrenceForJoinToken')
      .mockResolvedValue({ occurrence: { ...meeting } } as never);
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
      .spyOn(service as never, 'meetingPublishSources')
      .mockResolvedValue(['camera', 'microphone'] as never);
    jest
      .spyOn(service as never, 'issueRefreshSecret')
      .mockResolvedValue('session-secret' as never);
  });

  async function expectBanned(run: () => Promise<unknown>) {
    await expect(run()).rejects.toBeInstanceOf(RpcException);
    try {
      await run();
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'PARTICIPANT_BANNED' }),
      );
    }
    expect(mintToken).not.toHaveBeenCalled();
  }

  it('blocks a banned workspace user from joining', async () => {
    banService.isAnyKeyBanned.mockResolvedValue(true);
    await expectBanned(() =>
      service.joinAuthenticated(meeting.id, 'user-1', meeting.organizationId),
    );
  });

  it('blocks a banned guest from rejoining', async () => {
    banService.isAnyKeyBanned.mockResolvedValue(true);
    await expectBanned(() =>
      service.joinWithIdentityContext(meeting.joinToken!, {
        kind: 'guest',
        displayName: 'Ada',
        email: 'ada@example.com',
      }),
    );
  });

  it('blocks a banned participant from refreshing a LiveKit token', async () => {
    banService.assertNotBanned.mockRejectedValue(
      new RpcException({
        code: 'PARTICIPANT_BANNED',
        message: 'You are banned from this meeting',
      }),
    );
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: 'user-1',
      identityType: 'WORKSPACE_USER',
    });
    sessionService.getDeviceBySessionId = jest.fn().mockResolvedValue({
      sessionId: 'session-1',
      userId: 'user-1',
      identity: 'u:user-1',
      participantId: participant.id,
    });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: participant.id,
        userId: 'user-1',
        identity: 'u:user-1',
      },
    ]);

    await expectBanned(() =>
      service.refreshLivekitToken({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        sessionId: 'session-1',
      }),
    );
  });

  it('blocks a banned hostSecret host from claiming', async () => {
    participantRepo.findOne.mockResolvedValue({
      id: 'part-host',
      meetingId: meeting.id,
      role: 'host',
      identityType: 'GUEST',
      displayName: 'Host',
    });
    banService.assertNotBanned.mockRejectedValue(
      new RpcException({
        code: 'PARTICIPANT_BANNED',
        message: 'You are banned from this meeting',
      }),
    );
    await expectBanned(() =>
      service.hostClaim(meeting.joinToken!, { hostSecret: 'host-secret' }),
    );
  });

  it('allows join after the ban is lifted', async () => {
    banService.isAnyKeyBanned.mockResolvedValue(false);
    banService.assertNotBanned.mockResolvedValue(undefined);
    const result = await service.joinWithIdentityContext(meeting.joinToken!, {
      kind: 'guest',
      displayName: 'Ada',
      email: 'ada@example.com',
    });
    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalled();
  });
});

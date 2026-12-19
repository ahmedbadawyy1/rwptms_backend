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
import { generateLivekitToken } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingService } from './meeting.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;

describe('MeetingService join media defaults and mic lock', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    joinToken: 'join-token',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: { maxParticipants: 20, muteOnEntry: false, locked: false },
    passcodeEnabled: false,
    hostUserId: 'user-host',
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
  };
  const orgMeetPolicyService = {
    getEffective: jest.fn().mockResolvedValue({
      meetEnabled: { enabled: true },
    }),
    assertMemberMeetEnabled: jest.fn(),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(false),
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    onParticipantJoined: jest.fn(),
  };
  const redis = {
    get: jest.fn(),
    set: jest.fn(),
    exists: jest.fn().mockResolvedValue(false),
    sismember: jest.fn().mockResolvedValue(false),
  };
  const banService = {
    isAnyKeyBanned: jest.fn().mockResolvedValue(false),
    assertNotBanned: jest.fn().mockResolvedValue(undefined),
  };

  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mintToken.mockResolvedValue('lk-token');
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings },
    });
    participantRepo.findOne.mockResolvedValue({ ...attendee });
    sessionService.getDevicesForUser.mockResolvedValue([]);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    });
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    hostService.userCanModerate.mockResolvedValue(false);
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

  it('gives a rejoining host microphone grants when unmute is locked', async () => {
    participantRepo.findOne.mockResolvedValue({ ...host });
    hostService.isActiveHostParticipant.mockResolvedValue(true);
    hostService.userCanModerate.mockResolvedValue(true);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: false,
      mutedByHost: [],
    });

    const result = await service.joinAuthenticated(
      meeting.id,
      'user-host',
      meeting.organizationId,
    );

    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canPublishSources: expect.arrayContaining(['microphone']),
      }),
    );
    expect(result.mediaDefaults).toEqual({
      microphone: true,
      camera: true,
      speaker: true,
    });
  });

  it('keeps attendee microphone grants off when unmute is locked', async () => {
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: false,
      mutedByHost: [],
    });

    await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
    );

    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canPublishSources: ['camera', 'screen_share', 'screen_share_audio'],
      }),
    );
  });

  it('returns microphone default false for non-hosts when muteOnEntry is true', async () => {
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings, muteOnEntry: true },
    });

    const result = await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
    );

    expect(result.mediaDefaults).toEqual({
      microphone: false,
      camera: true,
      speaker: true,
    });
  });

  it('keeps additional device media defaults all-off when muteOnEntry is true', async () => {
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings, muteOnEntry: true },
    });
    sessionService.getDevicesForUser.mockResolvedValue([
      {
        sessionId: 'session-existing',
        userId: 'user-1',
        identity: 'u:user-1',
        participantId: attendee.id,
        deviceLabel: 'Desktop',
        platform: 'desktop',
        role: 'primary',
        connectedAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
    ]);

    const result = await service.joinAuthenticated(
      meeting.id,
      'user-1',
      meeting.organizationId,
      { mode: 'additional' },
    );

    expect(result.mediaDefaults).toEqual({
      microphone: false,
      camera: false,
      speaker: false,
    });
  });

  it('returns muteOnEntry media defaults on guest join', async () => {
    const result = await service.joinLivekitForParticipant(
      {
        ...meeting,
        settings: { ...meeting.settings, muteOnEntry: true },
      },
      {
        ...attendee,
        userId: null,
        identityType: 'GUEST',
      },
    );

    expect(result.mediaDefaults).toEqual({
      microphone: false,
      camera: true,
      speaker: true,
    });
  });
});

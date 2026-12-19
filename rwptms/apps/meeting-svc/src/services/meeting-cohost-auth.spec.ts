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
import { generateLivekitToken } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingService } from './meeting.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;

describe('Co-host authorization', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    joinToken: 'join-token',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: { maxParticipants: 20, locked: false },
    hostUserId: 'user-host',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  } as Meeting;

  const coHost = {
    id: 'part-cohost',
    meetingId: meeting.id,
    userId: 'user-cohost',
    identityType: 'WORKSPACE_USER',
    displayName: 'Co',
    role: 'co_host',
    leftAt: null,
  } as MeetingParticipant;

  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const participantRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: MeetingParticipant) => row),
    find: jest.fn().mockResolvedValue([]),
  };
  const sessionService = {
    updateWaitingTicket: jest.fn().mockResolvedValue(undefined),
    getModerationState: jest.fn().mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    }),
    addParticipant: jest.fn(),
    listParticipants: jest.fn().mockResolvedValue([]),
    get: jest.fn().mockResolvedValue(null),
    activePeopleCount: jest.fn().mockResolvedValue(0),
  };
  const hostService = {
    userCanModerate: jest.fn(),
    userIsActiveHost: jest.fn(),
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    onParticipantJoined: jest.fn(),
  };

  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mintToken.mockResolvedValue('lk-token');
    meetingRepo.findOne.mockResolvedValue({ ...meeting, settings: { ...meeting.settings } });
    participantRepo.findOne.mockResolvedValue({ ...coHost });
    hostService.userCanModerate.mockResolvedValue(true);
    hostService.userIsActiveHost.mockResolvedValue(false);
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      { emit: jest.fn() } as never,
      {} as never,
      sessionService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      hostService as never,
      {
        get: jest.fn(),
        set: jest.fn(),
        del: jest.fn(),
        sismember: jest.fn().mockResolvedValue(false),
      } as never,
    );
    jest
      .spyOn(service as never, 'notifyWaitingUpdated')
      .mockResolvedValue(undefined as never);
    jest
      .spyOn(service as never, 'meetingPublishSources')
      .mockResolvedValue(['camera', 'microphone'] as never);
    jest
      .spyOn(service as never, 'issueRefreshSecret')
      .mockResolvedValue('session-secret' as never);
    jest
      .spyOn(service as never, 'ensureLivekitRoomForJoin')
      .mockResolvedValue(undefined as never);
    jest.spyOn(service as never, 'countInMeeting').mockResolvedValue(0 as never);
    jest
      .spyOn(service as never, 'reconcileStaleDevices')
      .mockResolvedValue(undefined as never);
  });

  it('lets a co-host admit waiting users', async () => {
    await expect(
      service.admitWaiting(meeting.id, 'user-cohost', meeting.organizationId, 'ticket-1'),
    ).resolves.toEqual({ success: true });
    expect(hostService.userCanModerate).toHaveBeenCalled();
  });

  it('lets a co-host lock the room and still blocks ending the meeting', async () => {
    await expect(
      service.lockMeeting(meeting.id, 'user-cohost', meeting.organizationId),
    ).resolves.toEqual(expect.objectContaining({ id: meeting.id }));
    await expect(
      service.end(meeting.id, 'user-cohost', meeting.organizationId),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.end(meeting.id, 'user-cohost', meeting.organizationId);
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'FORBIDDEN' }),
      );
    }
  });

  it('keeps the co-host role and roomAdmin grant when the same participant reconnects', async () => {
    const result = await service.joinLivekitForParticipant(meeting, {
      ...coHost,
    });
    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        roomAdmin: true,
        metadata: expect.stringContaining('"role":"co_host"'),
      }),
    );
  });

  it('lets a co-host rejoin a locked meeting', async () => {
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { ...meeting.settings, locked: true },
    });
    await expect(
      (
        service as unknown as {
          assertMeetingNotLocked: (
            meeting: Meeting,
            userId?: string | null,
            participant?: MeetingParticipant | null,
          ) => Promise<void>;
        }
      ).assertMeetingNotLocked(
        { ...meeting, settings: { ...meeting.settings, locked: true } },
        'user-cohost',
        coHost,
      ),
    ).resolves.toBeUndefined();
  });

  it('blocks an attendee from joining a locked meeting', async () => {
    hostService.userCanModerate.mockResolvedValue(false);
    await expect(
      (
        service as unknown as {
          assertMeetingNotLocked: (
            meeting: Meeting,
            userId?: string | null,
            participant?: MeetingParticipant | null,
          ) => Promise<void>;
        }
      ).assertMeetingNotLocked(
        { ...meeting, settings: { ...meeting.settings, locked: true } },
        'user-attendee',
        { ...coHost, userId: 'user-attendee', role: 'attendee' },
      ),
    ).rejects.toBeInstanceOf(RpcException);
  });
});

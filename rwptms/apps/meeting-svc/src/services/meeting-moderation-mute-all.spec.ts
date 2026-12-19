jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    listLivekitParticipants: jest.fn(),
    muteLivekitPublishedTrack: jest.fn().mockResolvedValue(undefined),
    updateLivekitParticipantPermissions: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import {
  listLivekitParticipants,
  muteLivekitPublishedTrack,
  sendLivekitRoomData,
  updateLivekitParticipantPermissions,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingModerationService } from './meeting-moderation.service';
import { primaryLivekitIdentity } from './meeting-session.service';

const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;
const muteTrack = muteLivekitPublishedTrack as jest.MockedFunction<
  typeof muteLivekitPublishedTrack
>;
const updatePermissions =
  updateLivekitParticipantPermissions as jest.MockedFunction<
    typeof updateLivekitParticipantPermissions
  >;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;

describe('MeetingModerationService muteAll', () => {
  const meetingId = '11111111-1111-4111-8111-111111111111';
  const hostParticipantId = '22222222-2222-4222-8222-222222222222';
  const coHostParticipantId = '33333333-3333-4333-8333-333333333333';

  const meeting = {
    id: meetingId,
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-mute-all',
    hostUserId: 'user-host',
    status: 'live',
    settings: { screenSharePolicy: 'everyone' },
  } as Meeting;

  const hostRow = {
    id: hostParticipantId,
    meetingId,
    userId: 'user-host',
    role: 'host',
  } as MeetingParticipant;

  const coHostRow = {
    id: coHostParticipantId,
    meetingId,
    userId: 'user-cohost',
    role: 'co_host',
  } as MeetingParticipant;

  const attendees = Array.from({ length: 6 }, (_, i) => {
    const n = i + 1;
    return {
      participantId: `44444444-4444-4444-8444-44444444444${n}`,
      userId: `user-attendee-${n}`,
      identity: primaryLivekitIdentity(`user-attendee-${n}`),
      displayName: `Attendee ${n}`,
      joinedAt: '2026-01-01T00:00:00.000Z',
    };
  });

  const sessionParticipants = [
    {
      participantId: hostParticipantId,
      userId: 'user-host',
      identity: primaryLivekitIdentity('user-host'),
      displayName: 'Host',
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      participantId: coHostParticipantId,
      userId: 'user-cohost',
      identity: primaryLivekitIdentity('user-cohost'),
      displayName: 'Co-host',
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
    ...attendees,
  ];

  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
  };
  const moderationRepo = {
    save: jest.fn(async (row) => row),
    create: jest.fn((row) => row),
  };
  const sessionService = {
    listParticipants: jest.fn(),
    setModerationState: jest.fn(),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(true),
    isActiveHostParticipant: jest.fn(
      async (_id: string, participantId: string) =>
        participantId === hostParticipantId,
    ),
  };
  const banService = {};

  let service: MeetingModerationService;

  beforeEach(() => {
    jest.clearAllMocks();
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.find.mockResolvedValue([{ ...hostRow }, { ...coHostRow }]);
    participantRepo.findOne.mockImplementation(
      async ({ where }: { where: { id?: string } }) => {
        if (where.id === hostParticipantId) return { ...hostRow };
        if (where.id === coHostParticipantId) return { ...coHostRow };
        const attendee = attendees.find((row) => row.participantId === where.id);
        if (!attendee) return null;
        return {
          id: attendee.participantId,
          meetingId,
          userId: attendee.userId,
          role: 'attendee',
        };
      },
    );
    sessionService.listParticipants.mockResolvedValue(sessionParticipants);
    sessionService.setModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: true,
      mutedByHost: attendees.map((row) => row.participantId),
    });
    listLivekit.mockResolvedValue(
      sessionParticipants.map((row) => ({
        identity: row.identity,
        tracks: [
          { source: 'microphone', sid: `TR_${row.participantId}` },
          { source: 'camera', sid: `CAM_${row.participantId}` },
        ],
      })) as never,
    );
    muteTrack.mockResolvedValue(undefined);
    updatePermissions.mockResolvedValue(undefined);
    sendRoomData.mockResolvedValue(undefined);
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

  it('lists LiveKit participants once and mutes every non-host/co-host microphone', async () => {
    const state = await service.muteAll(meetingId, 'org-1', 'user-host', true);

    expect(listLivekit).toHaveBeenCalledTimes(1);
    expect(listLivekit).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
    );
    expect(muteTrack).toHaveBeenCalledTimes(attendees.length);
    for (const attendee of attendees) {
      expect(muteTrack).toHaveBeenCalledWith(
        expect.anything(),
        meeting.livekitRoom,
        attendee.identity,
        `TR_${attendee.participantId}`,
        true,
      );
      expect(updatePermissions).toHaveBeenCalledWith(
        expect.anything(),
        meeting.livekitRoom,
        attendee.identity,
        expect.any(Boolean),
        expect.any(Array),
      );
    }
    expect(muteTrack).not.toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      primaryLivekitIdentity('user-host'),
      expect.anything(),
      true,
    );
    expect(muteTrack).not.toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      primaryLivekitIdentity('user-cohost'),
      expect.anything(),
      true,
    );
    expect(state.mutedByHost).toEqual(attendees.map((row) => row.participantId));
    expect(moderationRepo.save).toHaveBeenCalled();
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.mute_all',
        meetingId,
      }),
    );
  });

  it('continues muting remaining participants when one mute fails', async () => {
    const failed = attendees[0];
    muteTrack.mockImplementation(async (_cfg, _room, identity) => {
      if (identity === failed.identity) {
        throw new Error('livekit mute failed');
      }
    });

    await expect(
      service.muteAll(meetingId, 'org-1', 'user-host', true),
    ).resolves.toEqual(
      expect.objectContaining({ muteAllActive: true }),
    );

    expect(listLivekit).toHaveBeenCalledTimes(1);
    expect(muteTrack).toHaveBeenCalledTimes(attendees.length);
    for (const attendee of attendees.slice(1)) {
      expect(muteTrack).toHaveBeenCalledWith(
        expect.anything(),
        meeting.livekitRoom,
        attendee.identity,
        `TR_${attendee.participantId}`,
        true,
      );
    }
    expect(sendRoomData).toHaveBeenCalled();
    expect(moderationRepo.save).toHaveBeenCalled();
  });

  it('bounds mute work to five participants at a time', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    muteTrack.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 25));
      inFlight -= 1;
    });

    await service.muteAll(meetingId, 'org-1', 'user-host', true);

    expect(maxInFlight).toBeLessThanOrEqual(5);
    expect(maxInFlight).toBeGreaterThan(1);
  });
});

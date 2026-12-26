jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    deleteLivekitRoom: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import { of } from 'rxjs';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingService } from './meeting.service';

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

describe('End meeting host session authorization', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    title: 'Standup',
    joinToken: 'join-token',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: { maxParticipants: 20, locked: false, waitingRoomEnabled: true },
    hostUserId: 'user-host',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  } as Meeting;

  const successor = {
    id: 'part-host',
    meetingId: meeting.id,
    userId: null,
    identityType: 'GUEST',
    displayName: 'Successor',
    role: 'host',
    leftAt: null,
  } as MeetingParticipant;

  const attendee = {
    ...successor,
    id: 'part-guest',
    displayName: 'Guest',
    role: 'attendee',
  } as MeetingParticipant;

  const sessionSecret = 'session-secret-value';
  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const participantRepo = {
    findOne: jest.fn(),
  };
  const hostService = {
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    userCanModerate: jest.fn().mockResolvedValue(false),
    cancelGraceForMeeting: jest.fn(),
  };
  const redis = {
    get: jest.fn(),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
  };

  let service: MeetingService;
  let liveMeeting: Meeting;

  beforeEach(() => {
    jest.clearAllMocks();
    liveMeeting = { ...meeting, status: 'live' };
    meetingRepo.findOne.mockResolvedValue(liveMeeting);
    participantRepo.findOne.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        if (where.id === successor.id) return { ...successor };
        if (where.id === attendee.id) return { ...attendee };
        return null;
      },
    );
    redis.get.mockResolvedValue(hashSecret(sessionSecret));
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      { emit: jest.fn() } as never,
      { send: jest.fn().mockReturnValue(of(true)) } as never,
      {
        markEnded: jest.fn().mockResolvedValue({
          hasLiveDoc: false,
          chat: [],
          hasWhiteboard: false,
          purgeAt: null,
        }),
      } as never,
      { onMeetingEnded: jest.fn().mockResolvedValue(undefined) } as never,
      { stopActiveForMeeting: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      hostService as never,
      redis as never,
    );
  });

  it('lets a transferred guest host end the meeting with the session secret', async () => {
    await expect(
      service.end(
        meeting.id,
        undefined,
        undefined,
        undefined,
        undefined,
        successor.id,
        sessionSecret,
      ),
    ).resolves.toEqual({ success: true });
    expect(liveMeeting.status).toBe('ended');
    expect(meetingRepo.save).toHaveBeenCalled();
  });

  it('rejects a regular attendee even with a valid session secret', async () => {
    await expect(
      service.end(
        meeting.id,
        undefined,
        undefined,
        undefined,
        undefined,
        attendee.id,
        sessionSecret,
      ),
    ).rejects.toBeInstanceOf(RpcException);
    expect(liveMeeting.status).toBe('live');
  });
});

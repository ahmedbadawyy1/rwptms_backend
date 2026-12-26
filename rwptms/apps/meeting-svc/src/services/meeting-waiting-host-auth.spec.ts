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
import { createHash } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingService } from './meeting.service';

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

describe('Waiting room host session authorization', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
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
    save: jest.fn(async (row: MeetingParticipant) => row),
    find: jest.fn().mockResolvedValue([]),
  };
  const sessionService = {
    listWaitingTickets: jest.fn(),
    updateWaitingTicket: jest.fn().mockResolvedValue(undefined),
  };
  const hostService = {
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    userCanModerate: jest.fn().mockResolvedValue(false),
  };
  const redis = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    sismember: jest.fn().mockResolvedValue(false),
  };

  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        if (where.id === successor.id) return { ...successor };
        if (where.id === attendee.id) return { ...attendee };
        return null;
      },
    );
    sessionService.listWaitingTickets.mockResolvedValue([
      {
        ticketId: 'ticket-1',
        displayName: 'Waiting Guest',
        email: null,
        userId: null,
        isGuest: true,
        requestedAt: '2026-12-27T00:00:00.000Z',
        status: 'waiting',
      },
    ]);
    redis.get.mockResolvedValue(hashSecret(sessionSecret));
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
      redis as never,
    );
    jest
      .spyOn(service as never, 'notifyWaitingUpdated')
      .mockResolvedValue(undefined as never);
  });

  it('lets a transferred guest host list waiting guests with the session secret', async () => {
    await expect(
      service.listWaiting(
        meeting.id,
        undefined,
        undefined,
        undefined,
        undefined,
        successor.id,
        sessionSecret,
      ),
    ).resolves.toEqual({
      waiting: [
        expect.objectContaining({
          ticketId: 'ticket-1',
          displayName: 'Waiting Guest',
        }),
      ],
    });
  });

  it('lets a transferred guest host admit a waiting guest', async () => {
    await expect(
      service.admitWaiting(
        meeting.id,
        undefined,
        undefined,
        'ticket-1',
        undefined,
        undefined,
        successor.id,
        sessionSecret,
      ),
    ).resolves.toEqual({ success: true });
    expect(sessionService.updateWaitingTicket).toHaveBeenCalledWith(
      meeting.id,
      meeting.organizationId,
      'ticket-1',
      expect.objectContaining({ status: 'admitted' }),
    );
  });

  it('rejects a regular attendee even with a valid session secret', async () => {
    await expect(
      service.listWaiting(
        meeting.id,
        undefined,
        undefined,
        undefined,
        undefined,
        attendee.id,
        sessionSecret,
      ),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('rejects an invalid session secret', async () => {
    redis.get.mockResolvedValue(hashSecret('other-secret-value'));
    await expect(
      service.listWaiting(
        meeting.id,
        undefined,
        undefined,
        undefined,
        undefined,
        successor.id,
        sessionSecret,
      ),
    ).rejects.toBeInstanceOf(RpcException);
  });
});

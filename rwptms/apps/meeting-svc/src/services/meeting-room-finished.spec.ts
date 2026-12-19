jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    deleteLivekitRoom: jest.fn().mockResolvedValue(undefined),
    ensureLivekitRoom: jest.fn().mockResolvedValue(undefined),
    livekitRoomExists: jest.fn().mockResolvedValue(false),
    generateLivekitToken: jest.fn().mockResolvedValue('lk-token'),
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { deleteLivekitRoom, sendLivekitRoomData } from '@rwptms/shared';
import { Meeting } from '../entities';
import {
  MeetingService,
  meetingEndedByHostKey,
  meetingRoomRecreateKey,
} from './meeting.service';

const deleteRoom = deleteLivekitRoom as jest.MockedFunction<
  typeof deleteLivekitRoom
>;
const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;

describe('MeetingService room_finished handling', () => {
  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const sessionService = {
    get: jest.fn(),
    markEnded: jest.fn().mockResolvedValue({
      hasLiveDoc: false,
      chat: [],
      hasWhiteboard: false,
      purgeAt: null,
    }),
  };
  const redis = {
    exists: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    get: jest.fn(),
  };
  const hostService = {
    cancelGraceForMeeting: jest.fn(),
    userCanModerate: jest.fn().mockResolvedValue(true),
    userIsActiveHost: jest.fn().mockResolvedValue(true),
  };
  const recording = { stopActiveForMeeting: jest.fn() };
  const attachments = { onMeetingEnded: jest.fn().mockResolvedValue(undefined) };
  const billingClient = { send: jest.fn().mockReturnValue(of(true)) };
  const eventClient = { emit: jest.fn() };
  let service: MeetingService;

  function liveMeeting(overrides: Partial<Meeting> = {}): Meeting {
    return {
      id: 'meet-1',
      organizationId: 'org-1',
      livekitRoom: 'rwptms-meeting-meet-1',
      status: 'live',
      title: 'Standup',
      hostUserId: 'host-1',
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 60 * 60_000),
      whiteboardId: null,
      settings: {},
      ...overrides,
    } as Meeting;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    redis.exists.mockResolvedValue(false);
    redis.set.mockResolvedValue(undefined);
    redis.del.mockResolvedValue(undefined);
    sessionService.get.mockResolvedValue({
      ended: false,
      devices: { 'session-1': { sessionId: 'session-1' } },
    });
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      {} as never,
      {} as never,
      eventClient as never,
      billingClient as never,
      sessionService as never,
      attachments as never,
      recording as never,
      {} as never,
      {} as never,
      {} as never,
      hostService as never,
      redis as never,
    );
  });

  it('keeps a live meeting live after a LiveKit restart room_finished', async () => {
    const meeting = liveMeeting();
    meetingRepo.findOne.mockResolvedValue(meeting);

    const result = await service.handleRoomFinished(meeting);

    expect(result).toBe('ignored');
    expect(meeting.status).toBe('live');
    expect(meetingRepo.save).not.toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      meetingRoomRecreateKey(meeting.id),
      '1',
      expect.any(Number),
    );
    expect(deleteRoom).not.toHaveBeenCalled();
  });

  it('ends the meeting when the schedule has passed and no devices remain', async () => {
    const meeting = liveMeeting({
      endsAt: new Date(Date.now() - 1_000),
    });
    meetingRepo.findOne.mockResolvedValue(meeting);
    sessionService.get.mockResolvedValue({ ended: false, devices: {} });

    const result = await service.handleRoomFinished(meeting);

    expect(result).toBe('ended');
    expect(meeting.status).toBe('ended');
    expect(meetingRepo.save).toHaveBeenCalled();
    expect(deleteRoom).toHaveBeenCalled();
  });

  it('keeps an elapsed meeting live when device sessions are still active', async () => {
    const meeting = liveMeeting({
      endsAt: new Date(Date.now() - 1_000),
    });
    meetingRepo.findOne.mockResolvedValue(meeting);

    const result = await service.handleRoomFinished(meeting);

    expect(result).toBe('ignored');
    expect(meeting.status).toBe('live');
    expect(redis.set).toHaveBeenCalledWith(
      meetingRoomRecreateKey(meeting.id),
      '1',
      expect.any(Number),
    );
  });

  it('permanently ends the meeting when the host chooses End for all', async () => {
    const meeting = liveMeeting();
    meetingRepo.findOne.mockResolvedValue(meeting);
    hostService.userCanModerate.mockResolvedValue(true);

    const result = await service.end(meeting.id, 'host-1', 'org-1');

    expect(result).toEqual({ success: true });
    expect(meeting.status).toBe('ended');
    expect(redis.set).toHaveBeenCalledWith(
      meetingEndedByHostKey(meeting.id),
      '1',
      expect.any(Number),
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({ type: 'meeting.ended', meetingId: meeting.id }),
    );
    expect(deleteRoom).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
    );
    expect(sendRoomData.mock.invocationCallOrder[0]).toBeLessThan(
      deleteRoom.mock.invocationCallOrder[0],
    );
  });

  it('does not reopen a meeting that the host already ended', async () => {
    const meeting = liveMeeting({ status: 'ended' });
    meetingRepo.findOne.mockResolvedValue(meeting);

    const result = await service.handleRoomFinished(meeting);

    expect(result).toBe('ignored');
    expect(meetingRepo.save).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });
});

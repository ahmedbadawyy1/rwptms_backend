jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    deleteLivekitRoom: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { Meeting } from '../entities';
import { MeetingService } from './meeting.service';

describe('MeetingService end transcription hook', () => {
  it('enqueues minutes when a transcribed meeting ends and still ends without STT', async () => {
    const meeting = {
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
    } as Meeting;
    const meetingRepo = {
      findOne: jest.fn().mockResolvedValue(meeting),
      save: jest.fn(async (row: Meeting) => row),
    };
    const transcription = { onMeetingEnded: jest.fn().mockResolvedValue(undefined) };
    const service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      {} as never,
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
      {
        cancelGraceForMeeting: jest.fn(),
        userCanModerate: jest.fn().mockResolvedValue(true),
        userIsActiveHost: jest.fn().mockResolvedValue(true),
      } as never,
      {
        set: jest.fn().mockResolvedValue(undefined),
        del: jest.fn().mockResolvedValue(undefined),
      } as never,
      undefined,
      transcription as never,
    );

    await service.end(meeting.id, 'host-1', 'org-1');
    expect(meeting.status).toBe('ended');
    expect(transcription.onMeetingEnded).toHaveBeenCalledWith(meeting);
  });
});

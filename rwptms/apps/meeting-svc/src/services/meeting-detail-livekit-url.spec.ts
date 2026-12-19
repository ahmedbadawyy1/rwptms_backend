import { ConfigService } from '@nestjs/config';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingService } from './meeting.service';

describe('MeetingService getById livekitWsUrl', () => {
  const wsUrl = 'wss://rtc.example.test';
  const apiKey = 'livekit-api-key-must-not-leak';
  const apiSecret = 'livekit-api-secret-must-not-leak';

  const meeting: Meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    hostUserId: 'user-host',
    organizerIdentityId: null,
    title: 'Standup',
    description: null,
    startsAt: new Date('2026-06-20T10:00:00.000Z'),
    endsAt: new Date('2026-06-20T11:00:00.000Z'),
    timezone: 'UTC',
    status: 'scheduled',
    livekitRoom: 'rwptms-meeting-meet-1',
    joinToken: 'join-token',
    meetingCode: '482913',
    kind: 'scheduled',
    passcodeEnabled: false,
    reminderEmailEnabled: false,
    settings: {},
    linkedTaskIds: [],
    recordingUrl: null,
    recordingDurationSec: null,
    whiteboardId: null,
    seriesId: null,
    occurrenceIndex: null,
    recurrenceRule: null,
    createdAt: new Date('2026-06-18T09:00:00.000Z'),
    updatedAt: new Date('2026-06-18T09:00:00.000Z'),
    cancelledAt: null,
    endedAt: null,
    participants: [
      {
        id: 'part-host',
        meetingId: 'meet-1',
        userId: 'user-host',
        role: 'host',
      } as MeetingParticipant,
    ],
  } as Meeting;

  const meetingRepo = {
    findOne: jest.fn(async () => meeting),
    save: jest.fn(async (row: Meeting) => row),
  };

  const config = {
    get: (key: string) => {
      if (key === 'LIVEKIT_WS_URL') return wsUrl;
      if (key === 'LIVEKIT_API_KEY') return apiKey;
      if (key === 'LIVEKIT_API_SECRET') return apiSecret;
      if (key === 'LIVEKIT_HTTP_URL') return 'https://rtc.example.test';
      if (key === 'PUBLIC_APP_URL') return 'http://localhost:5173';
      return undefined;
    },
  } as unknown as ConfigService;

  const service = new MeetingService(
    config,
    meetingRepo as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      get: jest.fn(),
      set: jest.fn(),
      exists: jest.fn().mockResolvedValue(false),
      del: jest.fn().mockResolvedValue(undefined),
    } as never,
  );

  it('returns the public LiveKit WS URL and omits API credentials', async () => {
    const detail = await service.getById('meet-1', 'user-host', 'org-1');
    expect(detail.livekitWsUrl).toBe(wsUrl);
    expect(JSON.stringify(detail)).not.toContain(apiKey);
    expect(JSON.stringify(detail)).not.toContain(apiSecret);
    expect(detail).not.toHaveProperty('livekitApiKey');
    expect(detail).not.toHaveProperty('livekitApiSecret');
  });
});

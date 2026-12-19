import { Meeting } from '../entities';
import {
  MeetingMomJobService,
  MEETING_MOM_QUEUE_KEY,
} from './meeting-mom-job.service';

describe('MeetingMomJobService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    title: 'Standup',
  } as Meeting;

  const meetingRepo = { findOne: jest.fn() };
  const segmentRepo = { find: jest.fn() };
  const chatAuditRepo = { find: jest.fn() };
  const minutesRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(),
    create: jest.fn((row) => row),
  };
  const sessionService = { getChatHistory: jest.fn() };
  const redis = {
    rpush: jest.fn(),
    lpop: jest.fn(),
    lmove: jest.fn(),
    lrem: jest.fn(),
  };
  const pollsService = {
    exportSnapshot: jest.fn().mockResolvedValue({ polls: [], questions: [] }),
  };

  let service: MeetingMomJobService;

  beforeEach(() => {
    jest.clearAllMocks();
    minutesRepo.findOne.mockResolvedValue(null);
    minutesRepo.save.mockImplementation(async (row) => ({
      id: 'min-1',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...row,
    }));
    redis.rpush.mockResolvedValue(1);
    redis.lpop.mockResolvedValue(null);
    sessionService.getChatHistory.mockResolvedValue([
      { guestDisplayName: 'Ada', body: 'We decided to ship Friday.' },
    ]);
    segmentRepo.find.mockResolvedValue([
      {
        speakerName: 'Ada',
        speakerIdentity: 'u:host-1',
        text: 'Action item: send the recap.',
        startMs: 0,
      },
    ]);
    meetingRepo.findOne.mockResolvedValue(meeting);
    chatAuditRepo.find.mockResolvedValue([]);
    service = new MeetingMomJobService(
      meetingRepo as never,
      segmentRepo as never,
      chatAuditRepo as never,
      minutesRepo as never,
      sessionService as never,
      redis as never,
      pollsService as never,
    );
  });

  it('creates a pending minutes row and queues the meeting', async () => {
    const minutes = await service.enqueue(meeting);
    expect(minutes.status).toBe('pending');
    expect(redis.rpush).toHaveBeenCalledWith(MEETING_MOM_QUEUE_KEY, `${meeting.id}:0`);
  });

  it('summarizes transcript and chat into a ready minutes record', async () => {
    minutesRepo.findOne.mockResolvedValue({
      id: 'min-1',
      meetingId: meeting.id,
      status: 'pending',
      summary: null,
      decisions: [],
      actionItems: [],
    });
    const ready = await service.processMeeting(meeting.id);
    expect(ready?.status).toBe('ready');
    expect(ready?.summary).toContain('Action item');
    expect(ready?.decisions?.length).toBeGreaterThan(0);
    expect(ready?.actionItems?.length).toBeGreaterThan(0);
    expect(minutesRepo.save).toHaveBeenCalled();
  });

  it('acks a queued job only after processing succeeds', async () => {
    redis.lmove
      .mockResolvedValueOnce(`${meeting.id}:0`)
      .mockResolvedValueOnce(null);
    minutesRepo.findOne.mockResolvedValue({
      id: 'min-1',
      meetingId: meeting.id,
      status: 'pending',
      summary: null,
      decisions: [],
      actionItems: [],
    });
    await service.drainQueue();
    expect(redis.lmove).toHaveBeenCalledWith(
      MEETING_MOM_QUEUE_KEY,
      'meeting:mom:processing',
    );
    expect(redis.lrem).toHaveBeenCalledWith(
      'meeting:mom:processing',
      1,
      `${meeting.id}:0`,
    );
  });

  it('requeues ready minutes when a moderator regenerates', async () => {
    minutesRepo.findOne.mockResolvedValue({
      id: 'min-1',
      meetingId: meeting.id,
      status: 'ready',
      summary: 'old',
    });
    const minutes = await service.regenerate(meeting);
    expect(minutes.status).toBe('pending');
    expect(redis.rpush).toHaveBeenCalledWith(MEETING_MOM_QUEUE_KEY, `${meeting.id}:0`);
  });
});

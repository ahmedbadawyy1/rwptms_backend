import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MeetingSvcController } from './meeting-svc.controller';
import { MeetingService } from './services/meeting.service';
import { ChatService } from './services/chat.service';
import { RecordingEventService } from './services/recording-event.service';
import { EngagementService } from './services/engagement.service';
import { AttachmentService } from './services/attachment.service';
import { ExportService } from './services/export.service';
import { WhiteboardBridgeService } from './services/whiteboard-bridge.service';
import { LiveDocPermissionService } from './services/live-doc-permission.service';
import { MeetingRecordingService } from './services/meeting-recording.service';
import { MeetingModerationService } from './services/meeting-moderation.service';
import { MeetingScreenShareService } from './services/meeting-screen-share.service';
import { MeetingCohostService } from './services/meeting-cohost.service';
import { MeetingReactionsService } from './services/meeting-reactions.service';
import { TaskioMeetService } from './services/taskio-meet.service';
import { MeetingTranscriptionService } from './services/meeting-transcription.service';
import { MeetingBreakoutService } from './services/meeting-breakout.service';
import { MeetingPollsService } from './services/meeting-polls.service';
import { WhiteboardPermissionService } from './services/whiteboard-permission.service';
import {
  Meeting,
  MeetingParticipant,
  MeetingAttachment,
  MeetingChatAudit,
  MeetingModerationEvent,
  MeetingRecording,
  MeetingRecordingEvent,
  MeetingEngagementEvent,
} from './entities';

const mockMeetingService = () => ({
  create: jest.fn(),
  list: jest.fn(),
  getById: jest.fn(),
  update: jest.fn(),
  cancel: jest.fn(),
  joinAuthenticated: jest.fn(),
  leave: jest.fn(),
  end: jest.fn(),
  addParticipants: jest.fn(),
  removeParticipant: jest.fn(),
  regeneratePasscode: jest.fn(),
  getPublicPreview: jest.fn(),
  guestJoin: jest.fn(),
});

describe('MeetingSvcController', () => {
  let controller: MeetingSvcController;
  let meetingService: ReturnType<typeof mockMeetingService>;

  beforeEach(async () => {
    meetingService = mockMeetingService();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MeetingSvcController],
      providers: [
        { provide: MeetingService, useValue: meetingService },
        { provide: ChatService, useValue: {} },
        { provide: RecordingEventService, useValue: {} },
        { provide: EngagementService, useValue: {} },
        { provide: AttachmentService, useValue: {} },
        { provide: ExportService, useValue: {} },
        { provide: WhiteboardBridgeService, useValue: {} },
        { provide: LiveDocPermissionService, useValue: {} },
        { provide: MeetingRecordingService, useValue: {} },
        { provide: MeetingModerationService, useValue: {} },
        { provide: MeetingScreenShareService, useValue: {} },
        { provide: MeetingCohostService, useValue: {} },
        { provide: MeetingReactionsService, useValue: {} },
        { provide: TaskioMeetService, useValue: {} },
        { provide: MeetingTranscriptionService, useValue: {} },
        { provide: MeetingBreakoutService, useValue: {} },
        { provide: MeetingPollsService, useValue: {} },
        { provide: WhiteboardPermissionService, useValue: {} },
        { provide: getRepositoryToken(Meeting), useValue: {} },
        { provide: getRepositoryToken(MeetingParticipant), useValue: {} },
        { provide: getRepositoryToken(MeetingAttachment), useValue: {} },
        { provide: getRepositoryToken(MeetingChatAudit), useValue: {} },
        { provide: getRepositoryToken(MeetingRecordingEvent), useValue: {} },
        { provide: getRepositoryToken(MeetingRecording), useValue: {} },
        { provide: getRepositoryToken(MeetingEngagementEvent), useValue: {} },
        { provide: getRepositoryToken(MeetingModerationEvent), useValue: {} },
      ],
    }).compile();

    controller = module.get<MeetingSvcController>(MeetingSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('list', () => {
    it('delegates to meetingService.list', async () => {
      const meetings = [{ id: 'mtg-1', title: 'Standup' }];
      meetingService.list.mockResolvedValue(meetings);

      const result = await controller.list({ userId: 'u1', orgId: 'org-1' });

      expect(meetingService.list).toHaveBeenCalledWith('u1', 'org-1', undefined);
      expect(result).toBe(meetings);
    });

    it('delegates upcoming filter', async () => {
      meetingService.list.mockResolvedValue([]);
      await controller.list({ userId: 'u1', orgId: 'org-1', filter: 'upcoming' });
      expect(meetingService.list).toHaveBeenCalledWith('u1', 'org-1', 'upcoming');
    });
  });

  describe('create', () => {
    it('delegates to meetingService.create with title', async () => {
      const meeting = { id: 'mtg-new', title: 'Planning' };
      meetingService.create.mockResolvedValue(meeting);

      const result = await controller.create({
        userId: 'u1',
        orgId: 'org-1',
        title: 'Planning',
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 3600000).toISOString(),
      });

      expect(meetingService.create).toHaveBeenCalledWith(
        'u1',
        'org-1',
        expect.objectContaining({ title: 'Planning' }),
      );
      expect(result).toBe(meeting);
    });
  });

  describe('cancel', () => {
    it('delegates to meetingService.cancel', async () => {
      meetingService.cancel.mockResolvedValue({ id: 'mtg-1', status: 'cancelled' });

      const result = await controller.cancel({
        userId: 'u1',
        orgId: 'org-1',
        meetingId: 'mtg-1',
      });

      expect(meetingService.cancel).toHaveBeenCalledWith(
        'mtg-1',
        'u1',
        'org-1',
        undefined,
      );
      expect(result).toEqual(expect.objectContaining({ status: 'cancelled' }));
    });
  });
});

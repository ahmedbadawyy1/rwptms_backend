import { Test, TestingModule } from '@nestjs/testing';
import { MeetingSvcController } from './meeting-svc.controller';
import { MeetingService } from './services/meeting.service';

const mockMeetingService = () => ({
  create: jest.fn(),
  list: jest.fn(),
  getById: jest.fn(),
  update: jest.fn(),
  cancel: jest.fn(),
  join: jest.fn(),
  leave: jest.fn(),
  end: jest.fn(),
  addParticipants: jest.fn(),
  removeParticipant: jest.fn(),
  regeneratePasscode: jest.fn(),
  publicPreview: jest.fn(),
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
        scheduledAt: new Date().toISOString(),
        durationMins: 60,
      });

      expect(meetingService.create).toHaveBeenCalledWith('u1', 'org-1', expect.objectContaining({ title: 'Planning' }));
      expect(result).toBe(meeting);
    });
  });

  describe('cancel', () => {
    it('delegates to meetingService.cancel', async () => {
      meetingService.cancel.mockResolvedValue({ id: 'mtg-1', status: 'canceled' });

      const result = await controller.cancel({ userId: 'u1', orgId: 'org-1', meetingId: 'mtg-1' });

      expect(meetingService.cancel).toHaveBeenCalledWith('mtg-1', 'u1', 'org-1');
      expect(result).toEqual(expect.objectContaining({ status: 'canceled' }));
    });
  });
});

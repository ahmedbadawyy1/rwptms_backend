import { Test, TestingModule } from '@nestjs/testing';
import { CommSvcController } from './comm-svc.controller';
import { ChannelService } from './services/channel.service';
import { MessageService } from './services/message.service';
import { VoiceService } from './services/voice.service';

const mockChannelService = () => ({
  listChannels: jest.fn(),
  createChannel: jest.fn(),
  getChannel: jest.fn(),
  updateChannel: jest.fn(),
  archiveChannel: jest.fn(),
  addMember: jest.fn(),
  removeMember: jest.fn(),
  markRead: jest.fn(),
  getOrCreateDmChannel: jest.fn(),
  ensureDefaultChannels: jest.fn(),
  addMembersToChannel: jest.fn(),
});

const mockMessageService = () => ({
  sendMessage: jest.fn(),
  listMessages: jest.fn(),
  editMessage: jest.fn(),
  deleteMessage: jest.fn(),
  reactToMessage: jest.fn(),
  pinMessage: jest.fn(),
  unpinMessage: jest.fn(),
  searchMessages: jest.fn(),
  getPinnedMessages: jest.fn(),
  getThreadReplies: jest.fn(),
});

const mockVoiceService = () => ({
  createRoom: jest.fn(),
  joinRoom: jest.fn(),
  leaveRoom: jest.fn(),
  leaveAllRooms: jest.fn(),
  endRoom: jest.fn(),
  muteParticipant: jest.fn(),
  listParticipants: jest.fn(),
  listRoomsByChannel: jest.fn(),
  getVoiceActivity: jest.fn(),
});

describe('CommSvcController', () => {
  let controller: CommSvcController;
  let channelService: ReturnType<typeof mockChannelService>;
  let messageService: ReturnType<typeof mockMessageService>;
  let voiceService: ReturnType<typeof mockVoiceService>;

  beforeEach(async () => {
    channelService = mockChannelService();
    messageService = mockMessageService();
    voiceService = mockVoiceService();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CommSvcController],
      providers: [
        { provide: ChannelService, useValue: channelService },
        { provide: MessageService, useValue: messageService },
        { provide: VoiceService, useValue: voiceService },
      ],
    }).compile();

    controller = module.get<CommSvcController>(CommSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('channelList', () => {
    it('delegates to channelService.listChannels', async () => {
      const expected = { channels: [], total: 0 };
      channelService.listChannels.mockResolvedValue(expected);

      const result = await controller.channelList({
        userId: 'u1',
        orgId: 'org-1',
      });

      expect(channelService.listChannels).toHaveBeenCalledWith('u1', 'org-1');
      expect(result).toBe(expected);
    });
  });

  describe('messageSend', () => {
    it('delegates to messageService.sendMessage', async () => {
      const msg = { id: 'msg-1', content: 'hello' };
      messageService.sendMessage.mockResolvedValue(msg);

      const result = await controller.messageSend({
        userId: 'u1',
        orgId: 'org-1',
        channelId: 'ch-1',
        content: 'hello',
      });

      expect(messageService.sendMessage).toHaveBeenCalled();
      expect(result).toBe(msg);
    });
  });
});

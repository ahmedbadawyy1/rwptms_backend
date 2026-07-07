import { RpcException } from '@nestjs/microservices';
import { MessageService } from './message.service';

describe('MessageService pin/unpin tenant isolation', () => {
  const orgA = '11111111-1111-1111-1111-111111111111';
  const userId = 'user-1';
  const channelId = 'channel-1';
  const messageId = 'msg-1';

  const messageRepo = { findOne: jest.fn(), update: jest.fn() };
  const memberRepo = { findOne: jest.fn() };

  const service = new MessageService(
    messageRepo as never,
    {} as never,
    memberRepo as never,
    {} as never,
    { emit: jest.fn() } as never,
    { send: jest.fn() } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    messageRepo.update.mockResolvedValue(undefined);
  });

  it('pinMessage rejects when message not in org', async () => {
    messageRepo.findOne.mockResolvedValue(null);

    await expect(
      service.pinMessage(messageId, channelId, userId, orgA),
    ).rejects.toMatchObject({ error: { code: 'NOT_FOUND' } });

    expect(messageRepo.update).not.toHaveBeenCalled();
  });

  it('pinMessage rejects non-members', async () => {
    messageRepo.findOne.mockResolvedValue({
      id: messageId,
      channelId,
      organizationId: orgA,
    });
    memberRepo.findOne.mockResolvedValue(null);

    await expect(
      service.pinMessage(messageId, channelId, userId, orgA),
    ).rejects.toMatchObject({ error: { code: 'FORBIDDEN' } });

    expect(messageRepo.update).not.toHaveBeenCalled();
  });

  it('pinMessage succeeds for org member', async () => {
    messageRepo.findOne.mockResolvedValue({
      id: messageId,
      channelId,
      organizationId: orgA,
    });
    memberRepo.findOne.mockResolvedValue({ channelId, userId });

    await expect(
      service.pinMessage(messageId, channelId, userId, orgA),
    ).resolves.toEqual({ pinned: true });

    expect(messageRepo.update).toHaveBeenCalledWith(messageId, { isPinned: true });
  });

  it('requires orgId', async () => {
    await expect(
      service.pinMessage(messageId, channelId, userId, ''),
    ).rejects.toBeInstanceOf(RpcException);
  });
});

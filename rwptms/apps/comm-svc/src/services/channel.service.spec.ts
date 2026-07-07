import { RpcException } from '@nestjs/microservices';
import { ChannelService } from './channel.service';

describe('ChannelService org isolation', () => {
  const orgA = '11111111-1111-1111-1111-111111111111';
  const orgB = '22222222-2222-2222-2222-222222222222';
  const userId = 'user-1';
  const channelId = 'channel-1';

  const channelRepo = { findOne: jest.fn() };
  const memberRepo = { findOne: jest.fn(), find: jest.fn() };

  const service = new ChannelService(
    channelRepo as never,
    memberRepo as never,
    {} as never,
    { emit: jest.fn() } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('getChannel returns NOT_FOUND for cross-org channel id', async () => {
    channelRepo.findOne.mockResolvedValue(null);

    await expect(service.getChannel(channelId, userId, orgA)).rejects.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });

    expect(channelRepo.findOne).toHaveBeenCalledWith({
      where: { id: channelId, organizationId: orgA },
    });
  });

  it('getChannel rejects when channel belongs to another org', async () => {
    channelRepo.findOne.mockResolvedValue(null);

    await expect(service.getChannel(channelId, userId, orgB)).rejects.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });

  it('getChannel requires orgId', async () => {
    await expect(service.getChannel(channelId, userId, '')).rejects.toBeInstanceOf(
      RpcException,
    );
  });
});

const listParticipants = jest.fn().mockResolvedValue([]);
const createRoom = jest.fn().mockResolvedValue(undefined);
const RoomServiceClient = jest.fn().mockImplementation(() => ({
  listParticipants,
  createRoom,
}));

jest.mock('livekit-server-sdk', () => ({
  RoomServiceClient,
}));

import {
  ensureLivekitRoom,
  listLivekitParticipants,
  type LivekitConfig,
} from './livekit';

function config(overrides: Partial<LivekitConfig> = {}): LivekitConfig {
  return {
    apiKey: 'shared-key',
    apiSecret: 'shared-secret',
    wsUrl: 'ws://localhost:7880',
    httpUrl: 'http://localhost:7880',
    ...overrides,
  };
}

describe('RoomServiceClient memoization', () => {
  beforeEach(() => {
    RoomServiceClient.mockClear();
    listParticipants.mockClear();
    createRoom.mockClear();
  });

  it('reuses one client for repeated calls with the same httpUrl and apiKey', async () => {
    const cfg = config();
    await listLivekitParticipants(cfg, 'room-a');
    await listLivekitParticipants(cfg, 'room-b');
    await ensureLivekitRoom(cfg, 'room-c');

    expect(RoomServiceClient).toHaveBeenCalledTimes(1);
    expect(RoomServiceClient).toHaveBeenCalledWith(
      cfg.httpUrl,
      cfg.apiKey,
      cfg.apiSecret,
    );
    expect(listParticipants).toHaveBeenCalledTimes(2);
    expect(createRoom).toHaveBeenCalledTimes(1);
  });

  it('creates a separate client when httpUrl or apiKey changes', async () => {
    await listLivekitParticipants(
      config({ apiKey: 'key-a', httpUrl: 'http://livekit-a:7880' }),
      'room-a',
    );
    await listLivekitParticipants(
      config({ apiKey: 'key-b', httpUrl: 'http://livekit-a:7880' }),
      'room-a',
    );
    await listLivekitParticipants(
      config({ apiKey: 'key-a', httpUrl: 'http://livekit-b:7880' }),
      'room-a',
    );

    expect(RoomServiceClient).toHaveBeenCalledTimes(3);
  });
});

const sendData = jest.fn().mockResolvedValue(undefined);
const incr = jest.fn();

jest.mock('livekit-server-sdk', () => ({
  RoomServiceClient: jest.fn().mockImplementation(() => ({
    sendData,
  })),
  DataPacket_Kind: { RELIABLE: 0, LOSSY: 1 },
}));

const evalSeq = jest.fn();
const expire = jest.fn().mockResolvedValue(1);
const del = jest.fn().mockResolvedValue(1);

jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({
    incr,
    eval: evalSeq,
    expire,
    del,
    connect: jest.fn().mockResolvedValue(undefined),
    status: 'ready',
  })),
);

import { sendLivekitRoomData } from './livekit';

const config = {
  apiKey: 'k',
  apiSecret: 's',
  wsUrl: 'ws://localhost:7880',
  httpUrl: 'http://localhost:7880',
};

function decodePayload(callIndex = 0): Record<string, unknown> {
  const raw = sendData.mock.calls[callIndex][1] as Uint8Array;
  return JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
}

describe('sendLivekitRoomData', () => {
  const originalRedisUrl = process.env.REDIS_URL;
  let seq = 0;

  beforeEach(() => {
    sendData.mockClear();
    incr.mockReset();
    evalSeq.mockReset();
    expire.mockClear();
    seq = 0;
    incr.mockImplementation(async () => {
      seq += 1;
      return seq;
    });
    evalSeq.mockImplementation(async (_script: string, _n: number, _key: string, last: string) => {
      seq += 1;
      const floor = Number(last) || 0;
      if (seq <= floor) seq = floor + 1;
      return seq;
    });
    process.env.REDIS_URL = 'redis://localhost:6379';
  });

  afterAll(() => {
    if (originalRedisUrl === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = originalRedisUrl;
    }
  });

  it('sends control packets with DataPacket_Kind.RELIABLE', async () => {
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'host_promoted',
      meetingId: 'meeting-1',
    });

    expect(sendData).toHaveBeenCalledTimes(1);
    expect(sendData.mock.calls[0][2]).toBe(0);
    expect(sendData.mock.calls[0][3]).toEqual({
      topic: 'meeting.control',
      destinationIdentities: undefined,
    });
  });

  it('stamps origin, v, ts, and increasing seq without changing type', async () => {
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'host_changed',
      meetingId: 'meeting-1',
      identity: 'host-2',
    });
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'host_promoted',
      meetingId: 'meeting-1',
      identity: 'host-2',
    });

    const first = decodePayload(0);
    const second = decodePayload(1);

    expect(first).toMatchObject({
      v: 1,
      origin: 'server',
      type: 'host_changed',
      meetingId: 'meeting-1',
      identity: 'host-2',
    });
    expect(second.type).toBe('host_promoted');
    expect(typeof first.ts).toBe('string');
    expect(Number.isNaN(Date.parse(String(first.ts)))).toBe(false);
    expect(typeof first.tsMs).toBe('number');
    expect(typeof first.seq).toBe('number');
    expect(second.seq as number).toBeGreaterThan(first.seq as number);
    expect(evalSeq).toHaveBeenCalled();
  });

  it('does not overwrite caller envelope fields', async () => {
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'meeting.room_locked',
      meetingId: 'meeting-1',
      v: 1,
      origin: 'server',
      seq: 42,
      ts: 99,
      locked: true,
    });

    expect(decodePayload()).toMatchObject({
      type: 'meeting.room_locked',
      meetingId: 'meeting-1',
      v: 1,
      origin: 'server',
      seq: 42,
      ts: 99,
      locked: true,
    });
    expect(incr).not.toHaveBeenCalled();
  });

  it('falls back to a monotonic seq when Redis is down', async () => {
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'meeting.waiting_updated',
      meetingId: 'meeting-fallback',
    });
    const first = decodePayload(0).seq as number;
    evalSeq.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    incr.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await sendLivekitRoomData(config, 'rwptms-meeting-1', {
      type: 'meeting.waiting_updated',
      meetingId: 'meeting-fallback',
    });
    const second = decodePayload(1).seq as number;
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThan(Date.now());
  });

  it('preserves custom topic and destinationIdentities', async () => {
    await sendLivekitRoomData(
      config,
      'rwptms-meeting-1',
      { type: 'muted' },
      'meeting.moderation',
      ['user-1'],
    );

    expect(sendData.mock.calls[0][2]).toBe(0);
    expect(sendData.mock.calls[0][3]).toEqual({
      topic: 'meeting.moderation',
      destinationIdentities: ['user-1'],
    });
  });
});

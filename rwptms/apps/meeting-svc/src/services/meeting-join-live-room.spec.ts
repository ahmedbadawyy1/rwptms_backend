jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    ensureLivekitRoom: jest.fn(),
    livekitRoomExists: jest.fn(),
    generateLivekitToken: jest.fn(),
    listLivekitParticipants: jest.fn(),
  };
});

import { ConfigService } from '@nestjs/config';
import {
  ensureLivekitRoom,
  generateLivekitToken,
  listLivekitParticipants,
  livekitRoomExists,
} from '@rwptms/shared';
import { Meeting } from '../entities';
import {
  MeetingService,
  shouldEnsureLivekitRoom,
} from './meeting.service';

const ensureRoom = ensureLivekitRoom as jest.MockedFunction<
  typeof ensureLivekitRoom
>;
const roomExists = livekitRoomExists as jest.MockedFunction<
  typeof livekitRoomExists
>;
const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;
const listLivekit = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;

describe('shouldEnsureLivekitRoom', () => {
  it('skips CreateRoom for a live meeting whose room still exists', () => {
    expect(shouldEnsureLivekitRoom('live', false)).toBe(false);
  });

  it('creates the room when the meeting is not live or LiveKit reports it missing', () => {
    expect(shouldEnsureLivekitRoom('scheduled', false)).toBe(true);
    expect(shouldEnsureLivekitRoom('live', true)).toBe(true);
  });
});

describe('MeetingService live join CreateRoom skip', () => {
  const meetingRepo = { save: jest.fn(async (row: Meeting) => row) };
  const sessionService = {
    activePeopleCount: jest.fn().mockResolvedValue(1),
    get: jest.fn().mockResolvedValue(null),
    pruneStaleDevices: jest.fn().mockResolvedValue([]),
    getModerationState: jest.fn(),
  };
  let service: MeetingService;

  beforeEach(() => {
    ensureRoom.mockReset().mockResolvedValue(undefined);
    roomExists.mockReset().mockResolvedValue(true);
    mintToken.mockReset().mockResolvedValue('lk-token');
    listLivekit.mockReset().mockResolvedValue([]);
    meetingRepo.save.mockClear();
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      sessionService as never,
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
    jest
      .spyOn(service as never, 'countInMeeting')
      .mockResolvedValue(1 as never);
  });

  function meeting(status: Meeting['status']): Meeting {
    return {
      id: 'meet-1',
      livekitRoom: 'rwptms-meeting-meet-1',
      status,
      settings: { maxParticipants: 20 },
    } as Meeting;
  }

  it('does not call LiveKit CreateRoom when joining a live meeting', async () => {
    const result = await (
      service as unknown as {
        issueLivekitJoin: (
          m: Meeting,
          identity: string,
          name: string,
        ) => Promise<{
          livekitToken: string;
          livekitWsUrl: string;
          tokenExpiresAt: string;
        }>;
      }
    ).issueLivekitJoin(meeting('live'), 'u:user-1', 'Ada');

    expect(roomExists).toHaveBeenCalledWith(
      expect.anything(),
      'rwptms-meeting-meet-1',
    );
    expect(ensureRoom).not.toHaveBeenCalled();
    expect(result.livekitToken).toBe('lk-token');
    expect(result.livekitWsUrl).toEqual(expect.any(String));
  });

  it('calls CreateRoom when the meeting is not yet live', async () => {
    await (
      service as unknown as {
        issueLivekitJoin: (
          m: Meeting,
          identity: string,
          name: string,
        ) => Promise<{
          livekitToken: string;
          livekitWsUrl: string;
          tokenExpiresAt: string;
        }>;
      }
    ).issueLivekitJoin(meeting('scheduled'), 'u:user-1', 'Ada');

    expect(ensureRoom).toHaveBeenCalled();
    expect(meetingRepo.save).toHaveBeenCalled();
  });

  it('creates the room when a live meeting is missing in LiveKit', async () => {
    roomExists.mockResolvedValue(false);
    await (
      service as unknown as {
        issueLivekitJoin: (
          m: Meeting,
          identity: string,
          name: string,
        ) => Promise<{
          livekitToken: string;
          livekitWsUrl: string;
          tokenExpiresAt: string;
        }>;
      }
    ).issueLivekitJoin(meeting('live'), 'u:user-1', 'Ada');

    expect(ensureRoom).toHaveBeenCalled();
  });

  it('recreates the LiveKit room when the needs-recreation flag is set', async () => {
    const redis = (service as unknown as { redis: { exists: jest.Mock; del: jest.Mock } })
      .redis;
    redis.exists.mockResolvedValue(true);
    await (
      service as unknown as {
        issueLivekitJoin: (
          m: Meeting,
          identity: string,
          name: string,
        ) => Promise<{
          livekitToken: string;
          livekitWsUrl: string;
          tokenExpiresAt: string;
        }>;
      }
    ).issueLivekitJoin(meeting('live'), 'u:user-1', 'Ada');

    expect(ensureRoom).toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalled();
  });
});

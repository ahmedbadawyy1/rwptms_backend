jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    generateLivekitToken: jest.fn().mockResolvedValue('lk-token'),
    livekitRoomExists: jest.fn().mockResolvedValue(true),
    ensureLivekitRoom: jest.fn().mockResolvedValue(undefined),
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
  };
});

import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import {
  generateLivekitToken,
  resolveLivekitTokenTtlSeconds,
} from '@rwptms/shared';
import { Meeting } from '../entities';
import {
  MeetingService,
  meetingBansKey,
  meetingRefreshSecretKey,
} from './meeting.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;

describe('LiveKit token TTL helpers', () => {
  it('defaults to 6 hours and parses LIVEKIT_TOKEN_TTL values', () => {
    expect(resolveLivekitTokenTtlSeconds(undefined)).toBe(6 * 60 * 60);
    expect(resolveLivekitTokenTtlSeconds('6h')).toBe(6 * 60 * 60);
    expect(resolveLivekitTokenTtlSeconds('30m')).toBe(30 * 60);
    expect(resolveLivekitTokenTtlSeconds('21600')).toBe(21600);
  });

  it('mints tokens with an explicit ttl', async () => {
    const actual = jest.requireActual('@rwptms/shared') as {
      generateLivekitToken: typeof generateLivekitToken;
    };
    const token = await actual.generateLivekitToken(
      {
        apiKey: 'devkey',
        apiSecret: 'devkey_secret_change_me_32chars!!',
        wsUrl: 'ws://localhost:7880',
        httpUrl: 'http://localhost:7880',
      },
      {
        roomName: 'room-1',
        identity: 'u:user-1',
        name: 'Ada',
        ttl: 3600,
      },
    );
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ) as { exp: number; nbf?: number };
    expect(payload.exp - (payload.nbf ?? payload.exp - 3600)).toBeGreaterThanOrEqual(
      3590,
    );
    expect(payload.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(3610);
  });
});

describe('MeetingService token refresh', () => {
  const meeting: Meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    kind: 'instant',
    joinToken: 'join-token',
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 60 * 60_000),
    settings: { maxParticipants: 20 },
  } as Meeting;

  const participant = {
    id: '11111111-1111-4111-8111-111111111111',
    meetingId: 'meet-1',
    userId: 'user-1',
    taskioIdentityId: '22222222-2222-4222-8222-222222222222',
    identityType: 'WORKSPACE_USER',
    displayName: 'Ada',
    role: 'attendee',
    lifecycleStatus: 'joined',
    leftAt: null,
  };

  const meetingRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: Meeting) => row),
  };
  const participantRepo = {
    findOne: jest.fn(),
    save: jest.fn(async (row: typeof participant) => row),
  };
  const sessionService = {
    get: jest.fn().mockResolvedValue({ devices: {}, participants: {} }),
    activePeopleCount: jest.fn().mockResolvedValue(1),
    pruneStaleDevices: jest.fn().mockResolvedValue([]),
    getDeviceBySessionId: jest.fn(),
    listParticipants: jest.fn(),
    addParticipant: jest.fn().mockResolvedValue({}),
    getModerationState: jest.fn(),
    getWaitingTicket: jest.fn(),
  };
  const redisStore = new Map<string, string>();
  const redisSets = new Map<string, Set<string>>();
  const redis = {
    get: jest.fn(async (key: string) => redisStore.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      redisStore.set(key, value);
    }),
    exists: jest.fn().mockResolvedValue(false),
    del: jest.fn().mockResolvedValue(undefined),
    sismember: jest.fn(async (key: string, member: string) =>
      Boolean(redisSets.get(key)?.has(member)),
    ),
  };
  const hostService = {
    isActiveHostParticipant: jest.fn().mockResolvedValue(false),
    getHostState: jest.fn().mockResolvedValue(null),
  };
  let service: MeetingService;

  beforeEach(() => {
    jest.clearAllMocks();
    redisStore.clear();
    redisSets.clear();
    mintToken.mockResolvedValue('lk-token');
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockResolvedValue({ ...participant });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: participant.id,
        userId: participant.userId,
        displayName: 'Ada',
        identity: 'u:user-1',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: false,
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    });
    sessionService.getDeviceBySessionId.mockResolvedValue({
      sessionId: 'session-1',
      userId: 'user-1',
      identity: 'u:user-1',
      participantId: participant.id,
    });
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    service = new MeetingService(
      {
        get: (key: string) =>
          key === 'LIVEKIT_TOKEN_TTL' ? '6h' : undefined,
      } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      {} as never,
      {} as never,
      sessionService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      hostService as never,
      redis as never,
    );
    jest
      .spyOn(service as never, 'resolveOccurrenceForJoinToken')
      .mockResolvedValue({ occurrence: { ...meeting } } as never);
    jest
      .spyOn(service as never, 'countInMeeting')
      .mockResolvedValue(1 as never);
  });

  it('returns tokenExpiresAt from join token minting', async () => {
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
    ).issueLivekitJoin(meeting, 'u:user-1', 'Ada');

    expect(result.livekitToken).toBe('lk-token');
    expect(result.livekitWsUrl).toEqual(expect.any(String));
    expect(Date.parse(result.tokenExpiresAt)).toBeGreaterThan(Date.now());
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ttl: 6 * 60 * 60 }),
    );
  });

  it('refreshes a workspace token with the current host grants', async () => {
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      role: 'host',
    });
    hostService.isActiveHostParticipant.mockResolvedValue(true);

    const result = await service.refreshLivekitToken({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'user-1',
      sessionId: 'session-1',
    });

    expect(result.livekitToken).toBe('lk-token');
    expect(result.tokenExpiresAt).toEqual(expect.any(String));
    expect(result.roomAdmin).toBe(true);
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        identity: 'u:user-1',
        roomAdmin: true,
      }),
    );
  });

  it('refreshes a Meet JWT participant from current co-host role', async () => {
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
      role: 'co_host',
    });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: participant.id,
        displayName: 'Ada',
        identity: `user-${participant.id}`,
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const result = await service.refreshLivekitToken({
      meetingId: meeting.id,
      taskioIdentityId: participant.taskioIdentityId,
    });

    expect(result.role).toBe('co_host');
    expect(result.roomAdmin).toBe(true);
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ roomAdmin: true }),
    );
  });

  it('refreshes a guest token when participantId and sessionSecret match', async () => {
    const secret = 'guest-session-secret-value';
    redisStore.set(
      meetingRefreshSecretKey(meeting.id, participant.id),
      createHash('sha256').update(secret).digest('hex'),
    );
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
      identityType: 'GUEST',
      role: 'attendee',
    });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: participant.id,
        displayName: 'Guest',
        identity: `guest-${participant.id}`,
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: false,
      mutedByHost: [],
    });

    const result = await service.refreshLivekitToken({
      joinToken: meeting.joinToken!,
      participantId: participant.id,
      sessionSecret: secret,
    });

    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        identity: `guest-${participant.id}`,
        canPublishSources: ['camera', 'screen_share', 'screen_share_audio'],
      }),
    );
  });

  it('keeps host microphone when rejoining a mic-locked meeting', async () => {
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      role: 'host',
    });
    hostService.isActiveHostParticipant.mockResolvedValue(true);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: false,
      mutedByHost: [],
    });

    const result = await service.refreshLivekitToken({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'user-1',
      sessionId: 'session-1',
    });

    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canPublishSources: expect.arrayContaining(['microphone']),
      }),
    );
  });

  it('keeps co-host microphone when unmute is locked', async () => {
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      role: 'co_host',
    });
    hostService.isActiveHostParticipant.mockResolvedValue(false);
    sessionService.getModerationState.mockResolvedValue({
      muteAllActive: true,
      allowParticipantsToUnmute: false,
      mutedByHost: ['11111111-1111-4111-8111-111111111111'],
    });

    await service.refreshLivekitToken({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'user-1',
      sessionId: 'session-1',
    });

    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canPublishSources: expect.arrayContaining(['microphone']),
      }),
    );
  });

  it('omits SCREEN_SHARE sources from a host_only participant token', async () => {
    meetingRepo.findOne.mockResolvedValue({
      ...meeting,
      settings: { maxParticipants: 20, screenSharePolicy: 'host_only' },
    });
    const result = await service.refreshLivekitToken({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'user-1',
      sessionId: 'session-1',
    });
    expect(result.livekitToken).toBe('lk-token');
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canPublishSources: ['camera', 'microphone'],
      }),
    );
  });

  it('refuses banned participants with PARTICIPANT_BANNED', async () => {
    redisSets.set(meetingBansKey(meeting.id), new Set(['user-1']));

    await expect(
      service.refreshLivekitToken({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        sessionId: 'session-1',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.refreshLivekitToken({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        sessionId: 'session-1',
      });
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'PARTICIPANT_BANNED' }),
      );
    }
  });

  it('rejects refresh with ticketId only and no ticketSecret', async () => {
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
      identityType: 'GUEST',
      role: 'attendee',
    });
    sessionService.getWaitingTicket.mockResolvedValue({
      ticketId: 'ticket-1',
      status: 'admitted',
      participantId: participant.id,
      ticketSecretHash: createHash('sha256').update('ticket-secret').digest('hex'),
    });

    await expect(
      service.refreshLivekitToken({
        joinToken: meeting.joinToken!,
        participantId: participant.id,
        ticketId: 'ticket-1',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.refreshLivekitToken({
        joinToken: meeting.joinToken!,
        participantId: participant.id,
        ticketId: 'ticket-1',
      });
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'UNAUTHORIZED' }),
      );
    }
  });

  it('refreshes a guest who dropped after admit instead of treating the drop as ended', async () => {
    const secret = 'guest-session-secret-value';
    redisStore.set(
      meetingRefreshSecretKey(meeting.id, participant.id),
      createHash('sha256').update(secret).digest('hex'),
    );
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
      identityType: 'GUEST',
      role: 'attendee',
      lifecycleStatus: 'joined',
      leftAt: new Date('2026-12-26T19:38:21.000Z'),
    });
    sessionService.listParticipants.mockResolvedValue([]);

    const result = await service.refreshLivekitToken({
      joinToken: meeting.joinToken!,
      participantId: participant.id,
      sessionSecret: secret,
    });

    expect(result.livekitToken).toBe('lk-token');
    expect(participantRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: participant.id,
        leftAt: null,
        lifecycleStatus: 'joined',
      }),
    );
    expect(sessionService.addParticipant).toHaveBeenCalled();
  });

  it('refuses refresh for a participant the host removed', async () => {
    const secret = 'guest-session-secret-value';
    redisStore.set(
      meetingRefreshSecretKey(meeting.id, participant.id),
      createHash('sha256').update(secret).digest('hex'),
    );
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
      identityType: 'GUEST',
      lifecycleStatus: 'kicked',
      leftAt: new Date(),
    });

    await expect(
      service.refreshLivekitToken({
        joinToken: meeting.joinToken!,
        participantId: participant.id,
        sessionSecret: secret,
      }),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.refreshLivekitToken({
        joinToken: meeting.joinToken!,
        participantId: participant.id,
        sessionSecret: secret,
      });
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'PARTICIPANT_REMOVED' }),
      );
    }
  });

  it('refuses ended meetings with MEETING_ENDED', async () => {
    meetingRepo.findOne.mockResolvedValue({ ...meeting, status: 'ended' });

    await expect(
      service.refreshLivekitToken({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        sessionId: 'session-1',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.refreshLivekitToken({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        sessionId: 'session-1',
      });
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'MEETING_ENDED' }),
      );
    }
  });
});

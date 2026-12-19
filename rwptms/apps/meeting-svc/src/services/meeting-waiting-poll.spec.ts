import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import { Meeting } from '../entities';
import { MeetingService } from './meeting.service';
import { RedisService } from './redis.service';
import {
  MeetingSessionService,
  WAITING_TICKET_REPLAY_WINDOW_MS,
  type MeetingWaitingTicket,
} from './meeting-session.service';

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

describe('MeetingService waiting poll', () => {
  let redis: RedisService;
  let sessions: MeetingSessionService;
  let service: MeetingService;
  const meetingIds: string[] = [];
  const meeting = {
    id: '',
    organizationId: 'org-1',
    joinToken: 'join-token',
    status: 'live',
  } as Meeting;
  const meetingRepo = {
    findOne: jest.fn(async () => meeting),
  };
  const participantRepo = {
    findOne: jest.fn(async () => null),
  };
  const identityService = {
    getTaskioIdentity: jest.fn(async (id: string) => ({
      id,
      displayName: 'Mina',
      email: 'mina@example.com',
    })),
  };

  beforeAll(() => {
    redis = redisService();
    sessions = new MeetingSessionService(redis);
    service = new MeetingService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      {} as never,
      {} as never,
      {} as never,
      sessions,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      identityService as never,
      {} as never,
      redis,
    );
  });

  beforeEach(() => {
    meeting.id = randomUUID();
    meetingIds.push(meeting.id);
    jest.spyOn(service, 'joinWithIdentityContext').mockResolvedValue({
      livekitToken: 'taskio-token',
      livekitWsUrl: 'ws://localhost:7880',
      participantId: 'part-1',
    });
    jest.spyOn(service, 'guestJoin').mockResolvedValue({
      livekitToken: 'guest-token',
      livekitWsUrl: 'ws://localhost:7880',
      participantId: 'guest-1',
    });
    jest.spyOn(service, 'joinAuthenticated').mockResolvedValue({
      livekitToken: 'member-token',
      livekitWsUrl: 'ws://localhost:7880',
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(meetingIds.splice(0).map((id) => sessions.purge(id)));
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  async function putTicket(
    ticket: MeetingWaitingTicket,
  ): Promise<void> {
    await sessions.addWaitingTicket(meeting.id, meeting.organizationId, ticket);
  }

  it('issues a join token for an admitted Taskio Meet user', async () => {
    const ticketId = randomUUID();
    const secret = 'taskio-ticket-secret';
    await putTicket({
      ticketId,
      status: 'admitted',
      displayName: 'Mina',
      isGuest: false,
      userId: null,
      taskioIdentityId: 'identity-1',
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
      joinContext: {
        identityContext: {
          kind: 'taskio_user',
          identity: { id: 'identity-1', displayName: 'Mina' },
        },
      },
    });

    const result = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );

    expect(result.status).toBe('admitted');
    expect(result.livekitToken).toBe('taskio-token');
    expect(service.joinWithIdentityContext).toHaveBeenCalledTimes(1);
    expect(service.joinAuthenticated).not.toHaveBeenCalled();
  });

  it('issues the Taskio Meet join when the admitted ticket has only taskioIdentityId', async () => {
    const ticketId = randomUUID();
    const secret = 'taskio-id-secret';
    await putTicket({
      ticketId,
      status: 'admitted',
      displayName: 'Mina',
      isGuest: false,
      userId: null,
      taskioIdentityId: 'identity-1',
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
      joinContext: { passcode: undefined },
    });

    const result = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );

    expect(result.status).toBe('admitted');
    expect(result.livekitToken).toBe('taskio-token');
    expect(identityService.getTaskioIdentity).toHaveBeenCalledWith('identity-1');
    expect(service.joinWithIdentityContext).toHaveBeenCalledWith(
      meeting.joinToken,
      expect.objectContaining({
        kind: 'taskio_user',
        identity: expect.objectContaining({ id: 'identity-1' }),
      }),
      expect.objectContaining({ passcode: undefined }),
      true,
    );
  });

  it('rejects a poll that omits the ticket secret', async () => {
    const ticketId = randomUUID();
    await putTicket({
      ticketId,
      status: 'waiting',
      displayName: 'Mina',
      isGuest: false,
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret('secret'),
    });

    await expect(
      service.pollWaiting(meeting.id, ticketId, meeting.joinToken!),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.pollWaiting(meeting.id, ticketId, meeting.joinToken!);
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'UNAUTHORIZED' }),
      );
    }
  });

  it('does not mint a second token after the ticket is redeemed', async () => {
    const ticketId = randomUUID();
    const secret = 'redeem-ticket-secret';
    await putTicket({
      ticketId,
      status: 'admitted',
      displayName: 'Mina',
      isGuest: false,
      userId: null,
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
      joinContext: {
        identityContext: {
          kind: 'taskio_user',
          identity: { id: 'identity-1', displayName: 'Mina' },
        },
      },
    });

    const first = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );
    const replay = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );

    expect(first.livekitToken).toBe('taskio-token');
    expect(replay.livekitToken).toBe('taskio-token');
    expect(service.joinWithIdentityContext).toHaveBeenCalledTimes(1);

    const stored = await sessions.getWaitingTicket(meeting.id, ticketId);
    await sessions.updateWaitingTicket(
      meeting.id,
      meeting.organizationId,
      ticketId,
      {
        redeemedAt: new Date(
          Date.now() - WAITING_TICKET_REPLAY_WINDOW_MS - 1_000,
        ).toISOString(),
        ...( {
          redeemedAtMs: Date.now() - WAITING_TICKET_REPLAY_WINDOW_MS - 1_000,
        } as object),
      },
    );
    expect(stored?.status).toBe('redeemed');

    await expect(
      service.pollWaiting(
        meeting.id,
        ticketId,
        meeting.joinToken!,
        undefined,
        secret,
      ),
    ).rejects.toBeInstanceOf(RpcException);

    try {
      await service.pollWaiting(
        meeting.id,
        ticketId,
        meeting.joinToken!,
        undefined,
        secret,
      );
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'WAITING_TICKET_REDEEMED' }),
      );
    }
    expect(service.joinWithIdentityContext).toHaveBeenCalledTimes(1);
  });

  it('returns waiting status when the ticket secret matches', async () => {
    const ticketId = randomUUID();
    const secret = 'waiting-secret';
    await putTicket({
      ticketId,
      status: 'waiting',
      displayName: 'Guest',
      isGuest: true,
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
    });

    await expect(
      service.pollWaiting(
        meeting.id,
        ticketId,
        meeting.joinToken!,
        undefined,
        secret,
      ),
    ).resolves.toEqual({ status: 'waiting' });
  });

  it('keeps the guest admit poll payload unchanged aside from the required secret', async () => {
    const ticketId = randomUUID();
    const secret = 'guest-ticket-secret';
    await putTicket({
      ticketId,
      status: 'admitted',
      displayName: 'Guest',
      isGuest: true,
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
      joinContext: {
        identityContext: {
          kind: 'guest',
          displayName: 'Guest',
        },
      },
    });

    const result = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'admitted',
        livekitToken: 'taskio-token',
        participantId: 'part-1',
      }),
    );
    expect(service.joinWithIdentityContext).toHaveBeenCalledWith(
      meeting.joinToken,
      expect.objectContaining({ kind: 'guest', displayName: 'Guest' }),
      expect.objectContaining({ passcode: undefined }),
      true,
    );
  });

  it('still issues a guest join for legacy guest tickets without identityContext', async () => {
    const ticketId = randomUUID();
    const secret = 'legacy-guest-secret';
    await putTicket({
      ticketId,
      status: 'admitted',
      displayName: 'Guest',
      isGuest: true,
      requestedAt: new Date().toISOString(),
      ticketSecretHash: hashSecret(secret),
      joinContext: { displayName: 'Guest' },
    });

    const result = await service.pollWaiting(
      meeting.id,
      ticketId,
      meeting.joinToken!,
      undefined,
      secret,
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'admitted',
        livekitToken: 'guest-token',
        participantId: 'guest-1',
      }),
    );
    expect(service.guestJoin).toHaveBeenCalledTimes(1);
    expect(service.joinWithIdentityContext).not.toHaveBeenCalled();
  });
});

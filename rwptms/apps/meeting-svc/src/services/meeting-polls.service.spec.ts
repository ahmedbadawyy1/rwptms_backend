jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import {
  MEETING_POLLS_TOPIC,
  sendLivekitRoomData,
} from '@rwptms/shared';
import {
  Meeting,
  MeetingParticipant,
  MeetingPoll,
  MeetingPollVote,
  MeetingQuestion,
  MeetingQuestionVote,
} from '../entities';
import { MeetingPollsService } from './meeting-polls.service';

const sendData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;

function repo<T extends { id?: string }>() {
  const rows: T[] = [];
  return {
    rows,
    create: jest.fn((data: T) => ({ ...data })),
    save: jest.fn(async (row: T) => {
      const next = {
        ...row,
        id: row.id ?? `id-${rows.length + 1}`,
        createdAt: (row as { createdAt?: Date }).createdAt ?? new Date(),
      } as T;
      const idx = rows.findIndex((r) => r.id && r.id === next.id);
      if (idx >= 0) rows[idx] = next;
      else rows.push(next);
      return next;
    }),
    find: jest.fn(async (opts?: { where?: Record<string, unknown> | Array<Record<string, unknown>> }) => {
      const match = (row: T, where: Record<string, unknown>) =>
        Object.entries(where).every(
          ([k, v]) => (row as Record<string, unknown>)[k] === v,
        );
      if (Array.isArray(opts?.where)) {
        return rows.filter((row) =>
          (opts?.where as Array<Record<string, unknown>>).some((w) => match(row, w)),
        );
      }
      return rows.filter((row) => match(row, opts?.where ?? {}));
    }),
    increment: jest.fn(async (where: { id?: string }, field: string, by: number) => {
      const row = rows.find((item) => item.id === where.id) as
        | (T & Record<string, number>)
        | undefined;
      if (row) row[field] = Number(row[field] ?? 0) + by;
    }),
    findOne: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      return (
        rows.find((row) =>
          Object.entries(opts?.where ?? {}).every(
            ([k, v]) => (row as Record<string, unknown>)[k] === v,
          ),
        ) ?? null
      );
    }),
    count: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      return rows.filter((row) =>
        Object.entries(opts?.where ?? {}).every(
          ([k, v]) => (row as Record<string, unknown>)[k] === v,
        ),
      ).length;
    }),
  };
}

describe('MeetingPollsService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-org1-meet-1',
    status: 'live',
    hostSecretHash: null,
  } as Meeting;

  const host = {
    id: '11111111-1111-4111-8111-111111111111',
    meetingId: 'meet-1',
    userId: 'host-user',
    role: 'host',
    displayName: 'Host',
  } as MeetingParticipant;

  const alice = {
    id: '22222222-2222-4222-8222-222222222222',
    meetingId: 'meet-1',
    userId: 'alice',
    role: 'attendee',
    displayName: 'Alice',
  } as MeetingParticipant;

  let meetingRepo: ReturnType<typeof repo<Meeting>>;
  let participantRepo: ReturnType<typeof repo<MeetingParticipant>>;
  let pollRepo: ReturnType<typeof repo<MeetingPoll>>;
  let voteRepo: ReturnType<typeof repo<MeetingPollVote>>;
  let questionRepo: ReturnType<typeof repo<MeetingQuestion>>;
  let questionVoteRepo: ReturnType<typeof repo<MeetingQuestionVote>>;
  let service: MeetingPollsService;

  const hostService = {
    userCanModerate: jest.fn(async (_m: Meeting, userId: string) => userId === 'host-user'),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(false),
  };
  const redis = { get: jest.fn().mockResolvedValue(null) };
  const breakoutRepo = { findOne: jest.fn().mockResolvedValue(null) };

  beforeEach(() => {
    jest.clearAllMocks();
    meetingRepo = repo<Meeting>();
    participantRepo = repo<MeetingParticipant>();
    pollRepo = repo<MeetingPoll>();
    voteRepo = repo<MeetingPollVote>();
    questionRepo = repo<MeetingQuestion>();
    questionVoteRepo = repo<MeetingQuestionVote>();
    meetingRepo.rows.push({ ...meeting });
    participantRepo.rows.push({ ...host }, { ...alice });
    breakoutRepo.findOne.mockResolvedValue(null);
    service = new MeetingPollsService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      pollRepo as never,
      voteRepo as never,
      questionRepo as never,
      questionVoteRepo as never,
      breakoutRepo as never,
      hostService as never,
      redis as never,
    );
  });

  async function rpcCode(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      throw new Error('expected RpcException');
    } catch (err) {
      expect(err).toBeInstanceOf(RpcException);
      return ((err as RpcException).getError() as { code: string }).code;
    }
  }

  async function createLaunchAnonymous() {
    const created = await service.createPoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      prompt: 'Ship it?',
      choiceType: 'single',
      options: ['Yes', 'No'],
      anonymous: true,
    });
    await service.launchPoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      pollId: created.id as string,
    });
    return created;
  }

  it('rejects a second vote from the same participant', async () => {
    const poll = await createLaunchAnonymous();
    const optionId = (poll.options as Array<{ id: string }>)[0].id;
    await service.vote({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
      pollId: poll.id as string,
      optionIds: [optionId],
    });
    await expect(
      rpcCode(
        service.vote({
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'alice',
          pollId: poll.id as string,
          optionIds: [optionId],
        }),
      ),
    ).resolves.toBe('POLL_ALREADY_VOTED');
  });

  it('forbids non-host/co-host from launching or closing polls', async () => {
    const created = await service.createPoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      prompt: 'Ship it?',
      choiceType: 'single',
      options: ['Yes', 'No'],
    });
    await expect(
      rpcCode(
        service.launchPoll({
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'alice',
          pollId: created.id as string,
        }),
      ),
    ).resolves.toBe('FORBIDDEN');
    await service.launchPoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      pollId: created.id as string,
    });
    await expect(
      rpcCode(
        service.closePoll({
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'alice',
          pollId: created.id as string,
        }),
      ),
    ).resolves.toBe('FORBIDDEN');
  });

  it('hides draft polls from participants and shows them to the host', async () => {
    const created = await service.createPoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      prompt: 'Ship it?',
      choiceType: 'single',
      options: ['Yes', 'No'],
    });
    const participantView = await service.listPolls({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
    });
    expect(participantView.polls).toEqual([]);
    const hostView = await service.listPolls({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
    });
    expect((hostView.polls as Array<{ id: string }>)[0].id).toBe(created.id);
  });

  it('broadcasts poll events on meeting.polls and lists state for late joiners', async () => {
    const poll = await createLaunchAnonymous();
    expect(sendData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({ type: 'meeting.poll.launched' }),
      MEETING_POLLS_TOPIC,
    );
    const listed = await service.listPolls({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
    });
    const polls = listed.polls as Array<Record<string, unknown>>;
    expect(polls).toHaveLength(1);
    expect(polls[0].id).toBe(poll.id);
    expect(polls[0].status).toBe('live');
  });

  it('never exposes voter identities on anonymous polls', async () => {
    const poll = await createLaunchAnonymous();
    const optionId = (poll.options as Array<{ id: string }>)[0].id;
    await service.vote({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
      pollId: poll.id as string,
      optionIds: [optionId],
    });
    const closed = await service.closePoll({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      pollId: poll.id as string,
    });
    expect(closed.voters).toBeUndefined();
    expect(JSON.stringify(closed)).not.toContain(alice.id);

    const listed = await service.listPolls({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
    });
    const hostView = (listed.polls as Array<Record<string, unknown>>)[0];
    expect(hostView.voters).toBeUndefined();
    expect(JSON.stringify(hostView)).not.toContain(alice.id);

    const closeBroadcast = sendData.mock.calls.find(
      (call) =>
        (call[2] as { type?: string }).type === 'meeting.poll.closed',
    );
    expect(JSON.stringify(closeBroadcast?.[2])).not.toContain(alice.id);
  });
});

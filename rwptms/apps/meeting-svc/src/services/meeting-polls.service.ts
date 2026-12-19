import { randomUUID, createHash, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { QueryFailedError, Repository } from 'typeorm';
import {
  MEETING_CONTROL_TYPES,
  MEETING_POLLS_TOPIC,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import {
  Meeting,
  MeetingBreakoutSession,
  MeetingParticipant,
  MeetingPoll,
  MeetingPollVote,
  MeetingQuestion,
  MeetingQuestionVote,
  type MeetingPollChoiceType,
  type MeetingPollOption,
} from '../entities';
import { verifyHostSecret } from '../utils/host-secret.util';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';
import { MeetingHostService } from './meeting-host.service';
import { RedisService } from './redis.service';
import { breakoutLivekitRoom } from './meeting-breakout.service';

const MEETING_REFRESH_SECRET_PREFIX = 'meeting:refresh-secret:';

export type PollAccess = {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  hostSecret?: string;
  participantId?: string;
  sessionSecret?: string;
};

export type CreatePollInput = PollAccess & {
  prompt: string;
  choiceType: MeetingPollChoiceType;
  options: string[];
  anonymous?: boolean;
  shareResults?: boolean;
};

export type VotePollInput = PollAccess & {
  pollId: string;
  optionIds: string[];
};

export type SubmitQuestionInput = PollAccess & {
  body: string;
  anonymous?: boolean;
};

export type AnswerQuestionInput = PollAccess & {
  questionId: string;
  answer: string;
};

@Injectable()
export class MeetingPollsService {
  private readonly logger = new Logger(MeetingPollsService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingPoll)
    private readonly pollRepo: Repository<MeetingPoll>,
    @InjectRepository(MeetingPollVote)
    private readonly voteRepo: Repository<MeetingPollVote>,
    @InjectRepository(MeetingQuestion)
    private readonly questionRepo: Repository<MeetingQuestion>,
    @InjectRepository(MeetingQuestionVote)
    private readonly questionVoteRepo: Repository<MeetingQuestionVote>,
    @InjectRepository(MeetingBreakoutSession)
    private readonly breakoutSessionRepo: Repository<MeetingBreakoutSession>,
    private readonly hostService: MeetingHostService,
    private readonly redis: RedisService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  async createPoll(input: CreatePollInput): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertLive(meeting);
    const prompt = (input.prompt ?? '').trim();
    if (!prompt || prompt.length > 500) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Poll prompt is required (max 500 characters)',
      });
    }
    if (input.choiceType !== 'single' && input.choiceType !== 'multi') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'choiceType must be single or multi',
      });
    }
    const options = this.parseOptions(input.options);
    const creator = await this.callerParticipant(meeting, input);
    const poll = await this.pollRepo.save(
      this.pollRepo.create({
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        prompt,
        choiceType: input.choiceType,
        anonymous: input.anonymous === true,
        shareResults: input.shareResults === true,
        status: 'draft',
        options,
        createdByParticipantId: creator?.id ?? null,
        launchedAt: null,
        closedAt: null,
      }),
    );
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.POLL_CREATED,
      meetingId: meeting.id,
      poll: this.serializePoll(poll, [], {
        includeResults: false,
        includeVoters: false,
        myVote: null,
      }),
    });
    return this.serializePoll(poll, [], {
      includeResults: true,
      includeVoters: !poll.anonymous,
      myVote: null,
    });
  }

  async listPolls(input: PollAccess): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    const caller = await this.requireParticipant(meeting, input);
    const moderator = await this.isModerator(meeting, input);
    const polls = (
      await this.pollRepo.find({
        where: { meetingId: meeting.id },
        order: { createdAt: 'ASC' },
      })
    ).filter((poll) => moderator || poll.status !== 'draft');
    const votes = polls.length
      ? await this.voteRepo.find({ where: { meetingId: meeting.id } })
      : [];
    return {
      meetingId: meeting.id,
      polls: polls.map((poll) => {
        const pollVotes = votes.filter((v) => v.pollId === poll.id);
        const myVote =
          pollVotes.find((v) => v.participantId === caller.id)?.optionIds ?? null;
        const includeResults = this.canSeeResults(poll, moderator);
        return this.serializePoll(poll, pollVotes, {
          includeResults,
          includeVoters: includeResults && !poll.anonymous && moderator,
          myVote,
        });
      }),
    };
  }

  async launchPoll(
    input: PollAccess & { pollId: string },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertLive(meeting);
    const poll = await this.requirePoll(meeting.id, input.pollId);
    if (poll.status !== 'draft') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Only draft polls can be launched',
      });
    }
    poll.status = 'live';
    poll.launchedAt = new Date();
    await this.pollRepo.save(poll);
    const serialized = this.serializePoll(poll, [], {
      includeResults: poll.shareResults,
      includeVoters: false,
      myVote: null,
    });
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.POLL_LAUNCHED,
      meetingId: meeting.id,
      poll: serialized,
    });
    return serialized;
  }

  async closePoll(
    input: PollAccess & { pollId: string },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    const poll = await this.requirePoll(meeting.id, input.pollId);
    if (poll.status !== 'live') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Only live polls can be closed',
      });
    }
    poll.status = 'closed';
    poll.closedAt = new Date();
    await this.pollRepo.save(poll);
    const votes = await this.voteRepo.find({ where: { pollId: poll.id } });
    const serialized = this.serializePoll(poll, votes, {
      includeResults: true,
      includeVoters: !poll.anonymous,
      myVote: null,
    });
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.POLL_CLOSED,
      meetingId: meeting.id,
      poll: this.serializePoll(poll, votes, {
        includeResults: true,
        includeVoters: false,
        myVote: null,
      }),
    });
    return serialized;
  }

  async vote(input: VotePollInput): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    this.assertLive(meeting);
    const participant = await this.requireParticipant(meeting, input);
    const poll = await this.requirePoll(meeting.id, input.pollId);
    if (poll.status !== 'live') {
      throw new RpcException({
        code: 'POLL_CLOSED',
        message: 'This poll is not open for voting',
      });
    }
    const optionIds = this.parseVoteOptions(poll, input.optionIds);
    const existing = await this.voteRepo.findOne({
      where: { pollId: poll.id, participantId: participant.id },
    });
    if (existing) {
      throw new RpcException({
        code: 'POLL_ALREADY_VOTED',
        message: 'You have already voted on this poll',
      });
    }
    try {
      await this.voteRepo.save(
        this.voteRepo.create({
          pollId: poll.id,
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          participantId: participant.id,
          optionIds,
        }),
      );
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new RpcException({
          code: 'POLL_ALREADY_VOTED',
          message: 'You have already voted on this poll',
        });
      }
      throw err;
    }

    const votes = await this.voteRepo.find({ where: { pollId: poll.id } });
    const includeResults = this.canSeeResults(poll, false);
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.POLL_VOTED,
      meetingId: meeting.id,
      pollId: poll.id,
      voteCount: votes.length,
      ...(includeResults
        ? {
            results: this.tally(poll, votes),
          }
        : {}),
    });

    const moderator = await this.isModerator(meeting, input);
    return this.serializePoll(poll, votes, {
      includeResults: this.canSeeResults(poll, moderator),
      includeVoters: moderator && !poll.anonymous,
      myVote: optionIds,
    });
  }

  async submitQuestion(
    input: SubmitQuestionInput,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    this.assertLive(meeting);
    const participant = await this.requireParticipant(meeting, input);
    const body = (input.body ?? '').trim();
    if (!body || body.length > 1000) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Question text is required (max 1000 characters)',
      });
    }
    const question = await this.questionRepo.save(
      this.questionRepo.create({
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        participantId: participant.id,
        body,
        anonymous: input.anonymous === true,
        status: 'open',
        answer: null,
        answeredByParticipantId: null,
        upvoteCount: 0,
      }),
    );
    const serialized = this.serializeQuestion(question, participant, {
      callerId: participant.id,
      moderator: false,
      myUpvote: false,
    });
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.QA_SUBMITTED,
      meetingId: meeting.id,
      question: this.serializeQuestion(question, participant, {
        callerId: null,
        moderator: false,
        myUpvote: false,
      }),
    });
    return serialized;
  }

  async listQuestions(input: PollAccess): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    const caller = await this.requireParticipant(meeting, input);
    const moderator = await this.isModerator(meeting, input);
    const questions = await this.questionRepo.find({
      where: { meetingId: meeting.id },
      order: { upvoteCount: 'DESC', createdAt: 'ASC' },
    });
    const votes = questions.length
      ? await this.questionVoteRepo.find({ where: { meetingId: meeting.id } })
      : [];
    const authorIds = [...new Set(questions.map((q) => q.participantId))];
    const authors = authorIds.length
      ? await this.participantRepo.find({
          where: authorIds.map((id) => ({ id, meetingId: meeting.id })),
        })
      : [];
    const authorById = new Map(authors.map((row) => [row.id, row]));
    return {
      meetingId: meeting.id,
      questions: questions.map((question) =>
        this.serializeQuestion(
          question,
          authorById.get(question.participantId) ?? null,
          {
            callerId: caller.id,
            moderator,
            myUpvote: votes.some(
              (v) =>
                v.questionId === question.id && v.participantId === caller.id,
            ),
          },
        ),
      ),
    };
  }

  async upvoteQuestion(
    input: PollAccess & { questionId: string },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    this.assertLive(meeting);
    const participant = await this.requireParticipant(meeting, input);
    const question = await this.requireQuestion(meeting.id, input.questionId);
    if (question.status === 'dismissed') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'This question is no longer open for upvotes',
      });
    }
    const existing = await this.questionVoteRepo.findOne({
      where: { questionId: question.id, participantId: participant.id },
    });
    if (existing) {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'You have already upvoted this question',
      });
    }
    try {
      await this.questionVoteRepo.save(
        this.questionVoteRepo.create({
          questionId: question.id,
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          participantId: participant.id,
        }),
      );
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new RpcException({
          code: 'CONFLICT',
          message: 'You have already upvoted this question',
        });
      }
      throw err;
    }
    await this.questionRepo.increment({ id: question.id }, 'upvoteCount', 1);
    question.upvoteCount += 1;
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.QA_UPVOTED,
      meetingId: meeting.id,
      questionId: question.id,
      upvoteCount: question.upvoteCount,
    });
    const author = await this.participantRepo.findOne({
      where: { id: question.participantId, meetingId: meeting.id },
    });
    return this.serializeQuestion(question, author, {
      callerId: participant.id,
      moderator: await this.isModerator(meeting, input),
      myUpvote: true,
    });
  }

  async answerQuestion(
    input: AnswerQuestionInput,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    const moderator = await this.requireParticipant(meeting, input);
    const question = await this.requireQuestion(meeting.id, input.questionId);
    const answer = (input.answer ?? '').trim();
    if (!answer || answer.length > 2000) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Answer text is required (max 2000 characters)',
      });
    }
    question.status = 'answered';
    question.answer = answer;
    question.answeredByParticipantId = moderator.id;
    await this.questionRepo.save(question);
    const author = await this.participantRepo.findOne({
      where: { id: question.participantId, meetingId: meeting.id },
    });
    const serialized = this.serializeQuestion(question, author, {
      callerId: moderator.id,
      moderator: true,
      myUpvote: false,
    });
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.QA_ANSWERED,
      meetingId: meeting.id,
      question: this.serializeQuestion(question, author, {
        callerId: null,
        moderator: false,
        myUpvote: false,
      }),
    });
    return serialized;
  }

  async dismissQuestion(
    input: PollAccess & { questionId: string },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    const question = await this.requireQuestion(meeting.id, input.questionId);
    question.status = 'dismissed';
    await this.questionRepo.save(question);
    await this.broadcast(meeting, MEETING_POLLS_TOPIC, {
      type: MEETING_CONTROL_TYPES.QA_DISMISSED,
      meetingId: meeting.id,
      questionId: question.id,
    });
    return { meetingId: meeting.id, questionId: question.id, status: 'dismissed' };
  }

  async exportSnapshot(meetingId: string): Promise<{
    polls: Record<string, unknown>[];
    questions: Record<string, unknown>[];
  }> {
    const polls = await this.pollRepo.find({
      where: { meetingId },
      order: { createdAt: 'ASC' },
    });
    const votes = polls.length
      ? await this.voteRepo.find({ where: { meetingId } })
      : [];
    const questions = await this.questionRepo.find({
      where: { meetingId },
      order: { createdAt: 'ASC' },
    });
    return {
      polls: polls.map((poll) =>
        this.serializePoll(
          poll,
          votes.filter((v) => v.pollId === poll.id),
          {
            includeResults: true,
            includeVoters: false,
            myVote: null,
          },
        ),
      ),
      questions: questions.map((question) =>
        this.serializeQuestion(question, null, {
          callerId: null,
          moderator: false,
          myUpvote: false,
        }),
      ),
    };
  }

  async hasEngagement(meetingId: string): Promise<boolean> {
    const [polls, questions] = await Promise.all([
      this.pollRepo.count({ where: { meetingId } }),
      this.questionRepo.count({ where: { meetingId } }),
    ]);
    return polls + questions > 0;
  }

  private canSeeResults(poll: MeetingPoll, moderator: boolean): boolean {
    if (moderator) return true;
    if (poll.status === 'closed') return true;
    return poll.shareResults;
  }

  private serializePoll(
    poll: MeetingPoll,
    votes: MeetingPollVote[],
    opts: {
      includeResults: boolean;
      includeVoters: boolean;
      myVote: string[] | null;
    },
  ): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      id: poll.id,
      meetingId: poll.meetingId,
      prompt: poll.prompt,
      choiceType: poll.choiceType,
      anonymous: poll.anonymous,
      shareResults: poll.shareResults,
      status: poll.status,
      options: poll.options,
      launchedAt: poll.launchedAt?.toISOString() ?? null,
      closedAt: poll.closedAt?.toISOString() ?? null,
      createdAt: poll.createdAt?.toISOString?.() ?? null,
      myVote: opts.myVote,
    };
    if (opts.includeResults) {
      payload.voteCount = votes.length;
      payload.results = this.tally(poll, votes);
      if (opts.includeVoters && !poll.anonymous) {
        payload.voters = votes.map((v) => ({
          participantId: v.participantId,
          optionIds: v.optionIds,
        }));
      }
    }
    return payload;
  }

  private serializeQuestion(
    question: MeetingQuestion,
    author: MeetingParticipant | null,
    opts: { callerId: string | null; moderator: boolean; myUpvote: boolean },
  ): Record<string, unknown> {
    const revealAuthor =
      !question.anonymous ||
      opts.moderator ||
      (opts.callerId != null && opts.callerId === question.participantId);
    return {
      id: question.id,
      meetingId: question.meetingId,
      body: question.body,
      anonymous: question.anonymous,
      status: question.status,
      answer: question.answer,
      upvoteCount: question.upvoteCount,
      myUpvote: opts.myUpvote,
      authorParticipantId: revealAuthor ? question.participantId : null,
      authorName: revealAuthor
        ? author?.displayName || 'Participant'
        : 'Anonymous',
      createdAt: question.createdAt?.toISOString?.() ?? null,
    };
  }

  private tally(
    poll: MeetingPoll,
    votes: MeetingPollVote[],
  ): Array<{ optionId: string; label: string; count: number }> {
    return poll.options.map((option) => ({
      optionId: option.id,
      label: option.label,
      count: votes.filter((vote) => vote.optionIds.includes(option.id)).length,
    }));
  }

  private parseOptions(raw: string[] | undefined): MeetingPollOption[] {
    const labels = (raw ?? [])
      .map((label) => String(label ?? '').trim())
      .filter(Boolean);
    if (labels.length < 2 || labels.length > 10) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Polls need between 2 and 10 options',
      });
    }
    return labels.map((label) => ({ id: randomUUID(), label }));
  }

  private parseVoteOptions(poll: MeetingPoll, optionIds: string[]): string[] {
    const unique = [...new Set((optionIds ?? []).map((id) => String(id)))];
    if (!unique.length) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Select at least one option',
      });
    }
    if (poll.choiceType === 'single' && unique.length !== 1) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Single-choice polls accept one option',
      });
    }
    const allowed = new Set(poll.options.map((o) => o.id));
    if (unique.some((id) => !allowed.has(id))) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Unknown poll option',
      });
    }
    return unique;
  }

  private async broadcast(
    meeting: Meeting,
    topic: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const rooms = [meeting.livekitRoom];
    const open = await this.breakoutSessionRepo.findOne({
      where: { meetingId: meeting.id, status: 'open' },
    });
    if (open) {
      for (let k = 1; k <= open.roomCount; k += 1) {
        rooms.push(breakoutLivekitRoom(meeting.livekitRoom, k));
      }
    }
    for (const room of rooms) {
      try {
        await sendLivekitRoomData(this.livekit, room, payload, topic);
      } catch (err) {
        this.logger.warn(
          `Poll/Q&A broadcast to ${room} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  private async requirePoll(
    meetingId: string,
    pollId: string,
  ): Promise<MeetingPoll> {
    const poll = await this.pollRepo.findOne({
      where: { id: pollId, meetingId },
    });
    if (!poll) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Poll not found' });
    }
    return poll;
  }

  private async requireQuestion(
    meetingId: string,
    questionId: string,
  ): Promise<MeetingQuestion> {
    const question = await this.questionRepo.findOne({
      where: { id: questionId, meetingId },
    });
    if (!question) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Question not found',
      });
    }
    return question;
  }

  private async requireModerator(access: PollAccess): Promise<Meeting> {
    const meeting = await this.loadMeeting(access);
    if (await this.isModerator(meeting, access)) return meeting;
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host or a co-host can perform this action',
    });
  }

  private async isModerator(
    meeting: Meeting,
    access: PollAccess,
  ): Promise<boolean> {
    if (access.hostSecret) {
      return verifyHostSecret(access.hostSecret, meeting.hostSecretHash);
    }
    if (
      access.userId &&
      (await this.hostService.userCanModerate(meeting, access.userId))
    ) {
      return true;
    }
    if (
      access.taskioIdentityId &&
      (await this.hostService.taskioIdentityCanModerate(
        meeting,
        access.taskioIdentityId,
      ))
    ) {
      return true;
    }
    return false;
  }

  private async requireParticipant(
    meeting: Meeting,
    access: PollAccess,
  ): Promise<MeetingParticipant> {
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
    }
    const participant = await this.callerParticipant(meeting, access);
    if (!participant) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You are not a participant in this meeting',
      });
    }
    return participant;
  }

  private async callerParticipant(
    meeting: Meeting,
    access: PollAccess,
  ): Promise<MeetingParticipant | null> {
    if (access.userId) {
      return this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: access.userId },
      });
    }
    if (access.taskioIdentityId) {
      return this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: access.taskioIdentityId,
        },
      });
    }
    if (access.participantId && access.sessionSecret) {
      const ok = await this.verifyRefreshSecret(
        meeting.id,
        access.participantId,
        access.sessionSecret,
      );
      if (!ok) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid session secret',
        });
      }
      return this.participantRepo.findOne({
        where: { id: access.participantId, meetingId: meeting.id },
      });
    }
    if (access.hostSecret) {
      return this.participantRepo.findOne({
        where: { meetingId: meeting.id, role: 'host' },
      });
    }
    return null;
  }

  private async loadMeeting(access: PollAccess): Promise<Meeting> {
    if (access.joinToken) {
      return resolveMeetingFromJoinToken(this.meetingRepo, access.joinToken, {
        requireJoinable: false,
      });
    }
    if (!access.meetingId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'meetingId is required',
      });
    }
    const meeting = await this.meetingRepo.findOne({
      where: { id: access.meetingId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (access.orgId && meeting.organizationId !== access.orgId) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
  }

  private async verifyRefreshSecret(
    meetingId: string,
    participantId: string,
    secret: string,
  ): Promise<boolean> {
    const stored = await this.redis.get(
      `${MEETING_REFRESH_SECRET_PREFIX}${meetingId}:${participantId}`,
    );
    if (!stored) return false;
    const actual = createHash('sha256').update(secret).digest('hex');
    const a = Buffer.from(stored, 'utf8');
    const b = Buffer.from(actual, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  private assertLive(meeting: Meeting): void {
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Polls and Q&A can only be used while the meeting is live',
      });
    }
  }

  private isUniqueViolation(err: unknown): boolean {
    if (!(err instanceof QueryFailedError)) return false;
    const driver = err as QueryFailedError & { code?: string; driverError?: { code?: string } };
    return driver.code === '23505' || driver.driverError?.code === '23505';
  }
}

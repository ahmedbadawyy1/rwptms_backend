import { createHash, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  MEETING_CAPTIONS_TOPIC,
  MEETING_CONTROL_TYPES,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import {
  Meeting,
  MeetingMinutes,
  MeetingParticipant,
  MeetingTranscriptSegment,
} from '../entities';
import { verifyHostSecret } from '../utils/host-secret.util';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';
import { MeetingHostService } from './meeting-host.service';
import { MeetingMomJobService } from './meeting-mom-job.service';
import { MeetingPollsService } from './meeting-polls.service';
import { RedisService } from './redis.service';

const MEETING_REFRESH_SECRET_PREFIX = 'meeting:refresh-secret:';

export type TranscriptionAccess = {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  hostSecret?: string;
  participantId?: string;
  sessionSecret?: string;
};

export type TranscriptSegmentInput = {
  speakerIdentity?: string;
  speakerName?: string;
  participantId?: string;
  startMs?: number;
  endMs?: number;
  language?: string;
  text?: string;
  isFinal?: boolean;
};

const TRANSCRIPTION_STATE_PREFIX = 'meeting:transcription:';
const TRANSCRIPTION_USED_PREFIX = 'meeting:transcription:used:';
const TRANSCRIPTION_INTENT_PREFIX = 'meeting:transcription:intent:';
const ROOM_FLAG_TTL_SEC = (4 * 60 + 10) * 60;

export function meetingTranscriptionStateKey(meetingId: string): string {
  return `${TRANSCRIPTION_STATE_PREFIX}${meetingId}`;
}

export function meetingTranscriptionUsedKey(meetingId: string): string {
  return `${TRANSCRIPTION_USED_PREFIX}${meetingId}`;
}

export function meetingTranscriptionIntentKey(meetingId: string): string {
  return `${TRANSCRIPTION_INTENT_PREFIX}${meetingId}`;
}

@Injectable()
export class MeetingTranscriptionService {
  private readonly logger = new Logger(MeetingTranscriptionService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingTranscriptSegment)
    private readonly segmentRepo: Repository<MeetingTranscriptSegment>,
    @InjectRepository(MeetingMinutes)
    private readonly minutesRepo: Repository<MeetingMinutes>,
    private readonly hostService: MeetingHostService,
    private readonly redis: RedisService,
    private readonly momJob: MeetingMomJobService,
    private readonly pollsService: MeetingPollsService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  sttProvider(): string | null {
    const raw = this.config.get<string>('MEET_STT_PROVIDER')?.trim().toLowerCase();
    if (!raw || raw === 'none' || raw === 'off' || raw === 'disabled') {
      return null;
    }
    return raw;
  }

  async start(access: TranscriptionAccess): Promise<Record<string, unknown>> {
    const provider = this.requireProvider();
    const meeting = await this.requireModerator(access);
    this.assertLive(meeting);

    let dispatchId: string | null = null;
    if (provider === 'livekit') {
      dispatchId = await this.dispatchLivekitAgent(meeting);
      if (!dispatchId) {
        await this.redis.set(
          meetingTranscriptionStateKey(meeting.id),
          JSON.stringify({
            status: 'failed',
            provider,
            dispatchId: null,
            startedAt: new Date().toISOString(),
          }),
          ROOM_FLAG_TTL_SEC,
        );
        await this.broadcastState(meeting, 'failed', provider);
        throw new RpcException({
          code: 'TRANSCRIPTION_UNAVAILABLE',
          message: 'Live transcription agent failed to start',
        });
      }
    } else {
      await this.redis.set(
        meetingTranscriptionIntentKey(meeting.id),
        JSON.stringify({
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          livekitRoom: meeting.livekitRoom,
          provider,
          requestedAt: new Date().toISOString(),
        }),
        ROOM_FLAG_TTL_SEC,
      );
    }

    await this.redis.set(
      meetingTranscriptionStateKey(meeting.id),
      JSON.stringify({
        status: 'active',
        provider,
        dispatchId,
        startedAt: new Date().toISOString(),
      }),
      ROOM_FLAG_TTL_SEC,
    );
    await this.redis.set(
      meetingTranscriptionUsedKey(meeting.id),
      '1',
      ROOM_FLAG_TTL_SEC,
    );
    await this.broadcastState(meeting, 'active', provider);
    return {
      meetingId: meeting.id,
      status: 'active',
      provider,
      dispatchId,
    };
  }

  async stop(access: TranscriptionAccess): Promise<Record<string, unknown>> {
    this.requireProvider();
    const meeting = await this.requireModerator(access);
    const state = await this.readState(meeting.id);
    if (state?.dispatchId) {
      await this.deleteLivekitDispatch(meeting.livekitRoom, state.dispatchId);
    }
    await this.redis.del(meetingTranscriptionStateKey(meeting.id));
    await this.redis.del(meetingTranscriptionIntentKey(meeting.id));
    await this.broadcastState(meeting, 'idle', state?.provider ?? this.sttProvider());
    return { meetingId: meeting.id, status: 'idle' };
  }

  async getTranscript(
    access: TranscriptionAccess,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireTranscriptReader(access);
    const segments = await this.segmentRepo.find({
      where: { meetingId: meeting.id },
      order: { startMs: 'ASC', createdAt: 'ASC' },
    });
    return {
      meetingId: meeting.id,
      segments: segments.map((row) => this.serializeSegment(row)),
    };
  }

  async getMinutes(
    access: TranscriptionAccess,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireTranscriptReader(access);
    const minutes = await this.minutesRepo.findOne({
      where: { meetingId: meeting.id },
    });
    if (!minutes) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Minutes are not available for this meeting',
      });
    }
    return this.serializeMinutes(minutes);
  }

  async regenerateMinutes(
    access: TranscriptionAccess,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(access);
    const minutes = await this.momJob.regenerate(meeting);
    return this.serializeMinutes(minutes);
  }

  async ingestSegment(
    meetingId: string,
    serviceKey: string | undefined,
    input: TranscriptSegmentInput,
  ): Promise<Record<string, unknown>> {
    this.assertServiceKey(serviceKey);
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    const text = input.text?.trim() ?? '';
    if (!text) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'text is required',
      });
    }
    const speakerIdentity = input.speakerIdentity?.trim() || 'unknown';
    const startMs = Number.isFinite(input.startMs) ? Number(input.startMs) : 0;
    const endMs = Number.isFinite(input.endMs) ? Number(input.endMs) : startMs;
    const language = input.language?.trim() || 'en';
    const isFinal = input.isFinal !== false;
    const payload = {
      type: MEETING_CONTROL_TYPES.CAPTION,
      meetingId: meeting.id,
      participantIdentity: speakerIdentity,
      speakerName: input.speakerName?.trim() || null,
      participantId: input.participantId ?? null,
      text,
      isFinal,
      final: isFinal,
      language,
      startMs,
      endMs,
    };

    let saved: MeetingTranscriptSegment | null = null;
    if (isFinal) {
      saved = await this.segmentRepo.save(
        this.segmentRepo.create({
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          participantId: input.participantId ?? null,
          speakerIdentity,
          speakerName: input.speakerName?.trim() || null,
          startMs,
          endMs,
          language,
          text,
        }),
      );
    }
    (payload as Record<string, unknown>).segmentId =
      saved?.id ?? `${meeting.id}:${startMs}:${speakerIdentity}`;

    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        payload,
        MEETING_CAPTIONS_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `Caption broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }

    return {
      meetingId: meeting.id,
      persisted: Boolean(saved),
      isFinal,
      segment: saved ? this.serializeSegment(saved) : payload,
    };
  }

  async onMeetingEnded(meeting: Meeting): Promise<void> {
    const segmentCount = await this.segmentRepo.count({
      where: { meetingId: meeting.id },
    });
    const state = await this.readState(meeting.id);
    const used = await this.redis.exists(meetingTranscriptionUsedKey(meeting.id));
    const hasPollsOrQa = await this.pollsService.hasEngagement(meeting.id);
    if (!segmentCount && state?.status !== 'active' && !used && !hasPollsOrQa) {
      return;
    }
    if (state?.dispatchId) {
      await this.deleteLivekitDispatch(meeting.livekitRoom, state.dispatchId);
    }
    await this.redis.del(meetingTranscriptionStateKey(meeting.id));
    await this.redis.del(meetingTranscriptionIntentKey(meeting.id));
    await this.momJob.enqueue(meeting);
  }

  private requireProvider(): string {
    const provider = this.sttProvider();
    if (!provider) {
      throw new RpcException({
        code: 'TRANSCRIPTION_UNAVAILABLE',
        message: 'Speech-to-text is not configured',
      });
    }
    return provider;
  }

  private assertServiceKey(provided: string | undefined): void {
    const expected = this.config
      .get<string>('MEET_TRANSCRIPTION_SERVICE_KEY')
      ?.trim();
    if (!expected || !provided) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid transcription service key',
      });
    }
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid transcription service key',
      });
    }
  }

  private async requireModerator(access: TranscriptionAccess): Promise<Meeting> {
    const meeting = await this.loadMeeting(access);
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return meeting;
    }
    if (
      access.userId &&
      (await this.hostService.userCanModerate(meeting, access.userId))
    ) {
      return meeting;
    }
    if (
      access.taskioIdentityId &&
      (await this.hostService.taskioIdentityCanModerate(
        meeting,
        access.taskioIdentityId,
      ))
    ) {
      return meeting;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host or a co-host can perform this action',
    });
  }

  private async requireTranscriptReader(
    access: TranscriptionAccess,
  ): Promise<Meeting> {
    const meeting = await this.loadMeeting(access);
    const policy = meeting.settings?.transcriptAccess ?? 'org';
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return meeting;
    }
    const isModerator =
      (access.userId &&
        (await this.hostService.userCanModerate(meeting, access.userId))) ||
      (access.taskioIdentityId &&
        (await this.hostService.taskioIdentityCanModerate(
          meeting,
          access.taskioIdentityId,
        )));
    if (isModerator) return meeting;
    if (policy === 'hosts') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host or a co-host can read the transcript',
      });
    }
    if (
      policy === 'org' &&
      access.orgId &&
      access.userId &&
      meeting.organizationId === access.orgId
    ) {
      return meeting;
    }
    if (policy === 'participants') {
      const participant = await this.findReaderParticipant(meeting, access);
      if (participant) return meeting;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'You cannot read this meeting transcript',
    });
  }

  private async findReaderParticipant(
    meeting: Meeting,
    access: TranscriptionAccess,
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
    return null;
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

  private async loadMeeting(access: TranscriptionAccess): Promise<Meeting> {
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

  private assertLive(meeting: Meeting): void {
    if (meeting.status !== 'live' && meeting.status !== 'scheduled') {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'This meeting is no longer active',
      });
    }
  }

  private async dispatchLivekitAgent(meeting: Meeting): Promise<string | null> {
    const agentName =
      this.config.get<string>('MEET_STT_AGENT_NAME')?.trim() ||
      'taskio-transcriber';
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { AgentDispatchClient } = require('livekit-server-sdk') as {
        AgentDispatchClient: new (
          host: string,
          key: string,
          secret: string,
        ) => {
          createDispatch: (
            roomName: string,
            agentName: string,
            opts?: { metadata?: string },
          ) => Promise<{ id?: string }>;
        };
      };
      const client = new AgentDispatchClient(
        this.livekit.httpUrl,
        this.livekit.apiKey,
        this.livekit.apiSecret,
      );
      const dispatch = await client.createDispatch(
        meeting.livekitRoom,
        agentName,
        {
          metadata: JSON.stringify({
            meetingId: meeting.id,
            organizationId: meeting.organizationId,
          }),
        },
      );
      return dispatch.id ?? null;
    } catch (err) {
      this.logger.warn(
        `LiveKit agent dispatch failed for ${meeting.id}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async deleteLivekitDispatch(
    roomName: string,
    dispatchId: string,
  ): Promise<void> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { AgentDispatchClient } = require('livekit-server-sdk') as {
        AgentDispatchClient: new (
          host: string,
          key: string,
          secret: string,
        ) => {
          deleteDispatch: (dispatchId: string, roomName: string) => Promise<void>;
        };
      };
      const client = new AgentDispatchClient(
        this.livekit.httpUrl,
        this.livekit.apiKey,
        this.livekit.apiSecret,
      );
      await client.deleteDispatch(dispatchId, roomName);
    } catch (err) {
      this.logger.warn(
        `LiveKit agent dispatch delete failed: ${(err as Error).message}`,
      );
    }
  }

  private async readState(meetingId: string): Promise<{
    status: string;
    provider: string;
    dispatchId: string | null;
  } | null> {
    const raw = await this.redis.get(meetingTranscriptionStateKey(meetingId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as {
        status: string;
        provider: string;
        dispatchId: string | null;
      };
    } catch {
      return null;
    }
  }

  private async broadcastState(
    meeting: Meeting,
    status: string,
    provider: string | null,
  ): Promise<void> {
    try {
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: MEETING_CONTROL_TYPES.TRANSCRIPTION_STATE,
        legacyType: MEETING_CONTROL_TYPES.TRANSCRIPTION_STATE_LEGACY,
        meetingId: meeting.id,
        status,
        enabled: status === 'active',
        provider,
      },
      MEETING_CAPTIONS_TOPIC,
    );
    } catch {
      /* non-fatal */
    }
  }

  private serializeSegment(
    row: MeetingTranscriptSegment,
  ): Record<string, unknown> {
    return {
      id: row.id,
      meetingId: row.meetingId,
      participantId: row.participantId,
      speakerIdentity: row.speakerIdentity,
      speakerName: row.speakerName,
      startMs: row.startMs,
      endMs: row.endMs,
      language: row.language,
      text: row.text,
      createdAt: row.createdAt?.toISOString?.() ?? null,
    };
  }

  private serializeMinutes(row: MeetingMinutes): Record<string, unknown> {
    return {
      id: row.id,
      meetingId: row.meetingId,
      status: row.status,
      summary: row.summary,
      decisions: row.decisions ?? [],
      actionItems: row.actionItems ?? [],
      polls: row.polls ?? [],
      questions: row.questions ?? [],
      failureReason: row.failureReason,
      createdAt: row.createdAt?.toISOString?.() ?? null,
      updatedAt: row.updatedAt?.toISOString?.() ?? null,
    };
  }
}

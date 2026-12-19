import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Repository } from 'typeorm';
import {
  NATS_PATTERNS,
  pickLivekitConfigFromEnv,
  resolveS3Config,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import { firstValueFrom } from 'rxjs';
import {
  Meeting,
  MeetingParticipant,
  MeetingRecording,
  type MeetingRecordingStatus,
} from '../entities';
import { MeetingSessionService } from './meeting-session.service';
import { RecordingEventService } from './recording-event.service';
import { MeetingHostService } from './meeting-host.service';

@Injectable()
export class MeetingRecordingService {
  private readonly logger = new Logger(MeetingRecordingService.name);
  private readonly livekit: LivekitConfig;
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly downloadTtlSec: number;
  private readonly recordingLayout: string;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingRecording)
    private readonly recordingRepo: Repository<MeetingRecording>,
    private readonly sessionService: MeetingSessionService,
    private readonly recordingEventService: RecordingEventService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    private readonly hostService: MeetingHostService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
    const resolved = resolveS3Config(config, 'rwptms-meeting-recordings');
    this.s3 = new S3Client(resolved.clientConfig);
    this.bucket =
      config.get<string>('MEETING_RECORDINGS_BUCKET')?.trim() ||
      'rwptms-meeting-recordings';
    this.downloadTtlSec = Number(
      config.get<string>('MEETING_RECORDING_DOWNLOAD_TTL_SEC') ?? 300,
    );
    this.recordingLayout =
      config.get<string>('MEETING_RECORDING_LAYOUT')?.trim() || 'speaker';
  }

  private async getMeetingOrThrow(
    meetingId: string,
    orgId: string,
  ): Promise<Meeting> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: meetingId, organizationId: orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
  }

  private async assertHost(meeting: Meeting, userId: string): Promise<void> {
    if (await this.hostService.userCanModerate(meeting, userId)) {
      return;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host can perform this action',
    });
  }

  private buildStorageKey(meeting: Meeting, recordingId: string): string {
    return `recordings/${meeting.organizationId}/${meeting.id}/${recordingId}.mp4`;
  }

  private async emitRecordingState(
    meeting: Meeting,
    state: {
      recordingId: string;
      status: string;
      startedAt: string;
      startedByUserId: string;
    } | null,
  ): Promise<void> {
    await this.sessionService.setRecordingState(
      meeting.id,
      meeting.organizationId,
      state,
    );
    try {
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: 'meeting.recording_state',
        meetingId: meeting.id,
        recordingId: state?.recordingId ?? null,
        status: state?.status ?? 'idle',
        startedAt: state?.startedAt ?? null,
        startedByUserId: state?.startedByUserId ?? null,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to send recording state for ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  private createEgressClient() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { EgressClient, EncodedFileOutput, S3Upload } = require(
      'livekit-server-sdk',
    ) as {
      EgressClient: new (host: string, key: string, secret: string) => {
        startRoomCompositeEgress: (
          roomName: string,
          output: unknown,
          opts?: Record<string, unknown>,
        ) => Promise<Record<string, unknown>>;
        stopEgress: (egressId: string) => Promise<Record<string, unknown>>;
        listEgress: (opts?: {
          roomName?: string;
          egressId?: string;
          active?: boolean;
        }) => Promise<Array<Record<string, unknown>>>;
      };
      EncodedFileOutput: new (opts: Record<string, unknown>) => unknown;
      S3Upload: new (opts: Record<string, unknown>) => unknown;
    };
    return {
      client: new EgressClient(
        this.livekit.httpUrl,
        this.livekit.apiKey,
        this.livekit.apiSecret,
      ),
      EncodedFileOutput,
      S3Upload,
    };
  }

  /** Safety net when egress webhooks fail: pull terminal status from LiveKit. */
  async reconcileFromLivekit(egressId: string): Promise<MeetingRecording | null> {
    if (!egressId || egressId.startsWith('pending-')) return null;
    try {
      const { client } = this.createEgressClient();
      const infos = await client.listEgress({ egressId });
      const info = infos[0];
      if (!info) return null;
      const fileResults =
        (info.fileResults as Array<Record<string, unknown>> | undefined) ??
        (info.file_results as Array<Record<string, unknown>> | undefined) ??
        [];
      const file = fileResults[0];
      const statusRaw = info.status;
      const status =
        typeof statusRaw === 'number'
          ? this.mapNumericEgressStatus(statusRaw)
          : statusRaw != null
            ? String(statusRaw)
            : null;
      return this.applyWebhookUpdate({
        egressId,
        status,
        fileInfo: file
          ? {
              filepath:
                (file.filepath as string | undefined) ??
                (file.filename as string | undefined) ??
                null,
              size: (file.size as number | string | bigint | undefined) ?? null,
              duration:
                (file.duration as number | string | bigint | undefined) ?? null,
            }
          : undefined,
        error: (info.error as string | undefined) ?? null,
      });
    } catch (err) {
      this.logger.warn(
        `reconcileFromLivekit failed ${egressId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private mapNumericEgressStatus(status: number): string {
    switch (status) {
      case 0:
        return 'EGRESS_STARTING';
      case 1:
        return 'EGRESS_ACTIVE';
      case 2:
        return 'EGRESS_ENDING';
      case 3:
        return 'EGRESS_COMPLETE';
      case 4:
        return 'EGRESS_FAILED';
      case 5:
        return 'EGRESS_ABORTED';
      case 6:
        return 'EGRESS_LIMIT_REACHED';
      default:
        return String(status);
    }
  }

  private scheduleReconcile(egressId: string): void {
    const delaysMs = [2_000, 5_000, 12_000];
    for (const delay of delaysMs) {
      setTimeout(() => {
        void this.reconcileFromLivekit(egressId).then((row) => {
          if (
            row &&
            (row.status === 'completed' || row.status === 'failed')
          ) {
            this.logger.log(
              `Reconciled recording ${row.id} → ${row.status} after ${delay}ms`,
            );
          }
        });
      }, delay);
    }
  }

  async start(meetingId: string, orgId: string, userId: string) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Recording can only start during a live meeting',
      });
    }

    // Recover stale / dead egress rows so a new recording can start.
    const stale = await this.recordingRepo.find({
      where: [
        { meetingId, status: 'starting' },
        { meetingId, status: 'recording' },
        { meetingId, status: 'stopping' },
        { meetingId, status: 'processing' },
      ],
    });
    for (const row of stale) {
      const ageMs = Date.now() - new Date(row.startedAt).getTime();
      const stopAgeMs = row.stoppedAt
        ? Date.now() - new Date(row.stoppedAt).getTime()
        : 0;
      const isPendingOnly = String(row.egressId).startsWith('pending-');
      const isDeadStop =
        row.status === 'stopping' && (stopAgeMs > 15_000 || ageMs > 60_000);
      if (isPendingOnly || isDeadStop || ageMs > 2 * 60_000) {
        row.status = 'failed';
        row.failureReason =
          row.failureReason ?? 'stale_or_incomplete_egress_session';
        row.stoppedAt = row.stoppedAt ?? new Date();
        await this.recordingRepo.save(row);
      }
    }

    const active = await this.recordingRepo.findOne({
      where: [
        { meetingId, status: 'starting' },
        { meetingId, status: 'recording' },
        { meetingId, status: 'stopping' },
        { meetingId, status: 'processing' },
      ],
      order: { startedAt: 'DESC' },
    });
    if (active) {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'A recording is already active or processing',
      });
    }

    const row = this.recordingRepo.create({
      meetingId,
      egressId: `pending-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      status: 'starting',
      storageKey: null,
      mimeType: 'video/mp4',
      sizeBytes: null,
      durationSec: null,
      startedByUserId: userId,
      startedAt: new Date(),
      stoppedAt: null,
      completedAt: null,
      failureReason: null,
    });
    await this.recordingRepo.save(row);

    const storageKey = this.buildStorageKey(meeting, row.id);
    try {
      const { client, EncodedFileOutput, S3Upload } = this.createEgressClient();
      const upload = new S3Upload({
        accessKey:
          this.config.get<string>('AWS_ACCESS_KEY_ID') ??
          this.config.get<string>('MINIO_ACCESS_KEY') ??
          'rwptms',
        secret:
          this.config.get<string>('AWS_SECRET_ACCESS_KEY') ??
          this.config.get<string>('MINIO_SECRET_KEY') ??
          'rwptms_secret',
        region:
          this.config.get<string>('AWS_REGION') ??
          this.config.get<string>('S3_REGION') ??
          'us-east-1',
        bucket: this.bucket,
        // Egress runs inside Docker and must reach MinIO via the compose network.
        endpoint:
          this.config.get<string>('MEETING_RECORDING_EGRESS_S3_ENDPOINT')?.trim() ||
          this.config.get<string>('S3_ENDPOINT_URL')?.trim() ||
          'http://minio:9000',
        forcePathStyle:
          (this.config.get<string>('S3_FORCE_PATH_STYLE') ?? 'true') === 'true',
      });
      const output = new EncodedFileOutput({
        filepath: storageKey,
        output: { case: 's3', value: upload },
      });
      const info = await client.startRoomCompositeEgress(
        meeting.livekitRoom,
        { file: output },
        {
          layout: this.recordingLayout,
        },
      );
      row.egressId = String(info.egressId ?? info.egress_id ?? row.egressId);
      row.storageKey = storageKey;
      row.status = 'starting';
      await this.recordingRepo.save(row);
    } catch (err) {
      row.status = 'failed';
      row.failureReason = (err as Error)?.message ?? 'egress_start_failed';
      row.stoppedAt = new Date();
      await this.recordingRepo.save(row);
      await this.emitRecordingState(meeting, null);
      throw new RpcException({
        code: 'EGRESS_UNAVAILABLE',
        message:
          'Cloud recording is unavailable. Ensure livekit-egress is running and LiveKit Redis is configured.',
      });
    }

    await this.recordingEventService.record({
      meetingId,
      orgId,
      userId,
      eventType: 'recording_started',
    });
    await this.emitRecordingState(meeting, {
      recordingId: row.id,
      status: 'starting',
      startedAt: row.startedAt.toISOString(),
      startedByUserId: userId,
    });
    this.eventClient.emit('meeting.recording_started', {
      meetingId,
      orgId,
      recordingId: row.id,
      startedByUserId: userId,
      startedAt: row.startedAt.toISOString(),
    });
    return this.serialize(row);
  }

  async stop(meetingId: string, orgId: string, userId: string, recordingId?: string) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);
    const row = recordingId
      ? await this.recordingRepo.findOne({ where: { id: recordingId, meetingId } })
      : await this.recordingRepo.findOne({
          where: [
            { meetingId, status: 'starting' },
            { meetingId, status: 'recording' },
            { meetingId, status: 'stopping' },
            { meetingId, status: 'processing' },
          ],
          order: { startedAt: 'DESC' },
        });
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Active recording not found',
      });
    }
    if (row.status === 'completed' || row.status === 'failed') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Recording is already finished',
      });
    }
    row.status = 'stopping';
    row.stoppedAt = new Date();
    await this.recordingRepo.save(row);
    const isPendingOnly = String(row.egressId).startsWith('pending-');
    if (!isPendingOnly) {
      try {
        const { client } = this.createEgressClient();
        await client.stopEgress(row.egressId);
      } catch (err) {
        const message = (err as Error).message ?? 'stop_egress_failed';
        this.logger.warn(`stopEgress failed ${row.egressId}: ${message}`);
        // Terminal LiveKit states (failed/complete/missing) cannot be stopped —
        // mark failed so the host can start a new recording.
        if (
          /does not exist|not found|unavailable|EGRESS_FAILED|EGRESS_ABORTED|cannot be stopped|already|complete/i.test(
            message,
          )
        ) {
          row.status = 'failed';
          row.failureReason = message;
          await this.recordingRepo.save(row);
          await this.emitRecordingState(meeting, null);
          return this.serialize(row);
        }
      }
    } else {
      row.status = 'failed';
      row.failureReason = 'egress_never_started';
      await this.recordingRepo.save(row);
      await this.emitRecordingState(meeting, null);
      return this.serialize(row);
    }
    await this.recordingEventService.record({
      meetingId,
      orgId,
      userId,
      eventType: 'recording_stopped',
    });
    await this.emitRecordingState(meeting, {
      recordingId: row.id,
      status: 'stopping',
      startedAt: row.startedAt.toISOString(),
      startedByUserId: row.startedByUserId,
    });
    this.scheduleReconcile(row.egressId);
    return this.serialize(row);
  }

  async list(meetingId: string, orgId: string, userId?: string | null, participantId?: string | null) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    if (!(userId && (await this.hostService.userCanModerate(meeting, userId)))) {
      const p = userId
        ? await this.participantRepo.findOne({ where: { meetingId, userId } })
        : participantId
          ? await this.participantRepo.findOne({ where: { meetingId, id: participantId } })
          : null;
      if (!p) throw new RpcException({ code: 'FORBIDDEN', message: 'Must be a meeting participant' });
    }
    const rows = await this.recordingRepo.find({ where: { meetingId }, order: { startedAt: 'DESC' } });
    return { items: rows.map((r) => this.serialize(r)), total: rows.length };
  }

  async get(meetingId: string, orgId: string, recordingId: string, userId?: string | null, participantId?: string | null) {
    const list = await this.list(meetingId, orgId, userId, participantId);
    const item = (list.items as Array<Record<string, unknown>>).find((r) => r.id === recordingId);
    if (!item) throw new RpcException({ code: 'NOT_FOUND', message: 'Recording not found' });
    return item;
  }

  async download(meetingId: string, orgId: string, recordingId: string, userId?: string | null, participantId?: string | null) {
    const row = await this.recordingRepo.findOne({ where: { id: recordingId, meetingId } });
    if (!row) throw new RpcException({ code: 'NOT_FOUND', message: 'Recording not found' });
    await this.get(meetingId, orgId, recordingId, userId, participantId);
    if (row.status !== 'completed' || !row.storageKey) {
      throw new RpcException({ code: 'CONFLICT', message: 'Recording is not ready for download' });
    }
    const downloadUrl = await (getSignedUrl as unknown as (
      client: unknown,
      command: unknown,
      opts: { expiresIn: number },
    ) => Promise<string>)(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: row.storageKey }), { expiresIn: this.downloadTtlSec });
    return { ...this.serialize(row), downloadUrl, expiresInSec: this.downloadTtlSec };
  }

  async stopActiveForMeeting(meetingId: string, orgId: string, userId: string): Promise<void> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const active = await this.recordingRepo.findOne({
      where: [
        { meetingId, status: 'starting' },
        { meetingId, status: 'recording' },
        { meetingId, status: 'processing' },
      ],
      order: { startedAt: 'DESC' },
    });
    if (!active) return;
    active.status = 'stopping';
    active.stoppedAt = new Date();
    await this.recordingRepo.save(active);
    try {
      const { client } = this.createEgressClient();
      await client.stopEgress(active.egressId);
    } catch (err) {
      const message = (err as Error).message ?? 'stop_egress_failed';
      this.logger.warn(
        `stopActiveForMeeting failed ${active.egressId}: ${message}`,
      );
      if (
        /does not exist|not found|unavailable|EGRESS_FAILED|cannot be stopped|already|complete/i.test(
          message,
        )
      ) {
        active.status = 'failed';
        active.failureReason = message;
        await this.recordingRepo.save(active);
        await this.emitRecordingState(meeting, null);
        return;
      }
    }
    await this.emitRecordingState(meeting, {
      recordingId: active.id,
      status: 'stopping',
      startedAt: active.startedAt.toISOString(),
      startedByUserId: active.startedByUserId,
    });
    this.scheduleReconcile(active.egressId);
  }

  /**
   * LiveKit protobuf / WebhookReceiver decodes int64 fields as bigint.
   * Math.floor(bigint) throws and aborts the webhook handler before save —
   * which left recordings stuck in `stopping` even when egress + MinIO succeeded.
   */
  private toFiniteNumber(value: unknown): number | null {
    if (value == null) return null;
    if (typeof value === 'bigint') {
      const asNumber = Number(value);
      return Number.isFinite(asNumber) ? asNumber : null;
    }
    const asNumber = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(asNumber) ? asNumber : null;
  }

  /** LiveKit FileInfo.duration is nanoseconds; tolerate accidental seconds. */
  private durationSecFromLivekit(value: unknown): number | null {
    const raw = this.toFiniteNumber(value);
    if (raw == null || raw < 0) return null;
    const seconds = raw >= 1_000_000 ? raw / 1e9 : raw;
    return Math.max(0, Math.floor(seconds));
  }

  async applyWebhookUpdate(input: {
    egressId: string;
    status?: string | null;
    fileInfo?: {
      filepath?: string | null;
      size?: number | string | bigint | null;
      duration?: number | string | bigint | null;
    };
    error?: string | null;
  }): Promise<MeetingRecording | null> {
    const row = await this.recordingRepo.findOne({ where: { egressId: input.egressId } });
    if (!row) {
      this.logger.warn(
        `Recording webhook ignored: no row for egressId=${input.egressId}`,
      );
      return null;
    }
    const prev = row.status;
    const next = this.mapWebhookStatus(input.status ?? null, prev);
    if (next) row.status = next;
    if (input.fileInfo?.filepath) row.storageKey = input.fileInfo.filepath;
    const sizeNum = this.toFiniteNumber(input.fileInfo?.size);
    if (sizeNum != null) row.sizeBytes = String(Math.trunc(sizeNum));
    else if (input.fileInfo?.size != null) row.sizeBytes = String(input.fileInfo.size);
    const durationSec = this.durationSecFromLivekit(input.fileInfo?.duration);
    if (durationSec != null) row.durationSec = durationSec;
    if (next === 'completed') row.completedAt = new Date();
    if (next === 'stopping' || next === 'processing') row.stoppedAt ??= new Date();
    if (next === 'failed') row.failureReason = input.error ?? 'egress_failed';
    await this.recordingRepo.save(row);
    this.logger.log(
      `Recording webhook applied egressId=${input.egressId} ${prev}→${row.status}`,
    );
    const meeting = await this.meetingRepo.findOne({ where: { id: row.meetingId } });
    if (meeting) {
      await this.emitRecordingState(
        meeting,
        row.status === 'completed' || row.status === 'failed'
          ? null
          : {
              recordingId: row.id,
              status: row.status,
              startedAt: row.startedAt.toISOString(),
              startedByUserId: row.startedByUserId,
            },
      );
    }
    if (prev !== row.status) {
      this.eventClient.emit('meeting.recording_status', {
        meetingId: row.meetingId,
        recordingId: row.id,
        status: row.status,
      });
    }
    return row;
  }

  private mapWebhookStatus(
    incoming: string | null,
    current: MeetingRecordingStatus,
  ): MeetingRecordingStatus | null {
    if (current === 'completed' || current === 'failed') return null;
    switch ((incoming ?? '').toLowerCase()) {
      case 'egress_starting':
      case 'starting':
        return 'starting';
      case 'egress_active':
      case 'active':
        return 'recording';
      case 'egress_ending':
      case 'ending':
        return 'stopping';
      case 'egress_complete':
      case 'complete':
      case 'egress_ended':
        return 'completed';
      case 'egress_failed':
      case 'failed':
      case 'egress_aborted':
      case 'aborted':
      case 'egress_limit_reached':
        return 'failed';
      default:
        return current === 'stopping' ? 'processing' : current;
    }
  }

  serialize(row: MeetingRecording): Record<string, unknown> {
    return {
      id: row.id,
      meetingId: row.meetingId,
      egressId: row.egressId,
      status: row.status,
      storageKey: row.storageKey,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      durationSec: row.durationSec,
      startedByUserId: row.startedByUserId,
      startedAt: row.startedAt.toISOString(),
      stoppedAt: row.stoppedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      failureReason: row.failureReason,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

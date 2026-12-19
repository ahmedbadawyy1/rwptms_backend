import {
  Controller,
  Headers,
  Logger,
  Optional,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { pickLivekitConfigFromEnv } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from './entities';
import { MeetingService } from './services/meeting.service';
import { MeetingSessionService } from './services/meeting-session.service';
import { MeetingRecordingService } from './services/meeting-recording.service';
import { MeetingScreenShareService } from './services/meeting-screen-share.service';
import { MeetingReactionsService } from './services/meeting-reactions.service';
import { MeetingMetricsService } from './services/meeting-metrics.service';
import {
  MeetingBreakoutService,
  parseBreakoutLivekitRoom,
} from './services/meeting-breakout.service';

@Controller()
export class MeetingHttpController {
  private readonly logger = new Logger(MeetingHttpController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly meetingService: MeetingService,
    private readonly sessionService: MeetingSessionService,
    private readonly meetingRecordingService: MeetingRecordingService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly screenShareService: MeetingScreenShareService,
    private readonly reactionsService: MeetingReactionsService,
    @Optional() private readonly metrics?: MeetingMetricsService,
    @Optional() private readonly breakoutService?: MeetingBreakoutService,
  ) {}

  @Post('livekit/webhook')
  async handleLivekitWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('authorization') authorization: string | undefined,
  ): Promise<{ ok: boolean }> {
    const remoteIp =
      (typeof req.ip === 'string' && req.ip) ||
      req.socket?.remoteAddress ||
      'unknown';

    const rawBody = req.rawBody;
    if (!rawBody || rawBody.length === 0) {
      this.metrics?.incWebhookRejected('missing_raw_body');
      this.logger.warn({
        event: 'livekit_webhook_rejected',
        reason: 'missing_raw_body',
        remoteIp,
      });
      throw new UnauthorizedException('Invalid LiveKit webhook signature');
    }
    const raw = rawBody.toString('utf8');

    let event: {
      event: string;
      room?: { name: string };
      participant?: { identity: string; sid?: string; metadata?: string };
      track?: {
        sid?: string;
        source?: string | number;
        type?: string | number;
        name?: string;
      };
      topic?: string;
      data?: string | Uint8Array;
      egressInfo?: {
        egressId?: string;
        egress_id?: string;
        status?: string | number;
        error?: string;
        roomName?: string;
        room_name?: string;
        fileResults?: Array<{
          filename?: string;
          filepath?: string;
          size?: number | string | bigint;
          duration?: number | string | bigint;
        }>;
        file_results?: Array<{
          filename?: string;
          filepath?: string;
          size?: number | string | bigint;
          duration?: number | string | bigint;
        }>;
      };
    };

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { WebhookReceiver } = require('livekit-server-sdk') as {
        WebhookReceiver: new (
          key: string,
          secret: string,
        ) => { receive: (body: string, auth: string) => Promise<typeof event> };
      };
      const livekit = pickLivekitConfigFromEnv({
        LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
        LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
        LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
        LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
        NODE_ENV: process.env.NODE_ENV,
      });
      const receiver = new WebhookReceiver(livekit.apiKey, livekit.apiSecret);
      event = await receiver.receive(raw, authorization ?? '');
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'webhook_verification_failed';
      this.metrics?.incWebhookRejected(reason);
      this.logger.warn({
        event: 'livekit_webhook_rejected',
        reason,
        remoteIp,
      });
      throw new UnauthorizedException('Invalid LiveKit webhook signature');
    }

    const isEgressEvent = [
      'egress_started',
      'egress_updated',
      'egress_ended',
    ].includes(event.event);

    // Egress webhooks often omit room.name — handle them before the room gate.
    if (isEgressEvent) {
      const info = event.egressInfo;
      const file =
        info?.fileResults?.[0] ??
        info?.file_results?.[0] ??
        null;
      const egressId = info?.egressId ?? info?.egress_id;
      if (egressId) {
        const statusRaw = info?.status;
        const status =
          typeof statusRaw === 'number'
            ? this.mapNumericEgressStatus(statusRaw)
            : statusRaw != null
              ? String(statusRaw)
              : event.event;
        try {
          await this.meetingRecordingService.applyWebhookUpdate({
            egressId,
            status,
            fileInfo: file
              ? {
                  filepath: file.filepath ?? file.filename ?? null,
                  size: file.size ?? null,
                  duration: file.duration ?? null,
                }
              : undefined,
            error: info?.error ?? null,
          });
        } catch (err) {
          this.logger.error(
            `Failed to apply egress webhook ${egressId}: ${(err as Error).message}`,
            (err as Error).stack,
          );
          throw err;
        }
      } else {
        this.logger.warn(
          `Egress webhook ${event.event} missing egressId`,
        );
      }
      return { ok: true };
    }

    const roomName =
      event.room?.name ??
      event.egressInfo?.roomName ??
      event.egressInfo?.room_name;
    if (!roomName?.startsWith('rwptms-meeting-')) {
      return { ok: true };
    }

    const breakout = parseBreakoutLivekitRoom(roomName);
    const parentRoom = breakout?.parentRoom ?? roomName;
    const meeting = await this.meetingRepo.findOne({
      where: { livekitRoom: parentRoom },
    });
    if (!meeting) return { ok: true };

    // Sub-room joins must not drive main-meeting presence.
    // A sub-room leave is a real leave only when the identity is gone from
    // the parent room and every open breakout room.
    if (breakout) {
      const identity = event.participant?.identity;
      const leftEvent =
        event.event === 'participant_left' ||
        event.event === 'participant_connection_aborted';
      if (!leftEvent || !identity) {
        return { ok: true };
      }
      const stillPresent = this.breakoutService
        ? await this.breakoutService.isIdentityStillPresent(meeting, identity)
        : true;
      if (stillPresent) {
        return { ok: true };
      }
      try {
        await this.screenShareService.onPresenterLeft(meeting, identity);
      } catch (err) {
        this.logger.warn(
          `presenter release failed: ${(err as Error).message}`,
        );
      }
      try {
        const result = await this.meetingService.onLivekitIdentityLeft(
          meeting.id,
          identity,
          event.participant?.sid || undefined,
          { force: true },
        );
        if (result.personLeft) {
          await this.meetingService.reconcileStaleDevices(meeting);
          const active = await this.sessionService.activePeopleCount(meeting.id);
          if (
            active === 0 &&
            meeting.status === 'live' &&
            meeting.endsAt.getTime() <= Date.now()
          ) {
            try {
              await this.meetingService.endAsSystem(meeting.id);
            } catch (err) {
              this.logger.warn(
                `Auto-end failed for ${meeting.id}: ${(err as Error).message}`,
              );
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `breakout participant_left handler failed: ${(err as Error).message}`,
        );
      }
      return { ok: true };
    }

    if (event.event === 'participant_joined' && event.participant?.identity) {
      try {
        await this.meetingService.onLivekitParticipantJoined(
          meeting.id,
          event.participant.identity,
          event.participant.sid || undefined,
          event.participant.metadata,
        );
      } catch (err) {
        this.logger.warn(
          `participant_joined handler failed: ${(err as Error).message}`,
        );
      }
    }

    if (
      (event.event === 'track_published' || event.event === 'track_unpublished') &&
      event.participant?.identity
    ) {
      try {
        if (event.event === 'track_published') {
          await this.screenShareService.onTrackPublished(
            meeting,
            event.participant.identity,
            event.track?.source,
            event.track?.sid,
          );
        } else {
          await this.screenShareService.onTrackUnpublished(
            meeting,
            event.participant.identity,
            event.track?.source,
          );
        }
      } catch (err) {
        this.logger.warn(
          `${event.event} screen-share handler failed: ${(err as Error).message}`,
        );
      }
    }

    if (
      (event.event === 'participant_left' ||
        event.event === 'participant_connection_aborted') &&
      event.participant?.identity
    ) {
      const identity = event.participant.identity;
      try {
        await this.screenShareService.onPresenterLeft(meeting, identity);
      } catch (err) {
        this.logger.warn(
          `presenter release failed: ${(err as Error).message}`,
        );
      }
      try {
        const result = await this.meetingService.onLivekitIdentityLeft(
          meeting.id,
          identity,
          event.participant.sid || undefined,
        );
        if (result.personLeft) {
          await this.meetingService.reconcileStaleDevices(meeting);
          const active = await this.sessionService.activePeopleCount(meeting.id);
          if (
            active === 0 &&
            meeting.status === 'live' &&
            meeting.endsAt.getTime() <= Date.now()
          ) {
            try {
              await this.meetingService.endAsSystem(meeting.id);
            } catch (err) {
              this.logger.warn(
                `Auto-end failed for ${meeting.id}: ${(err as Error).message}`,
              );
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `participant_left handler failed: ${(err as Error).message}`,
        );
      }
    }

    if (
      (event.event === 'data_received' || event.event === 'data') &&
      event.participant?.identity
    ) {
      try {
        const raw =
          typeof event.data === 'string'
            ? event.data
            : event.data
              ? Buffer.from(event.data as Uint8Array).toString('utf8')
              : '';
        const payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        await this.reactionsService.handleIntent({
          meeting,
          identity: event.participant.identity,
          topic: (event as { topic?: string }).topic ?? null,
          payload,
        });
      } catch (err) {
        this.logger.warn(
          `intent handler failed: ${(err as Error).message}`,
        );
      }
    }

    if (event.event === 'room_finished') {
      try {
        await this.meetingService.handleRoomFinished(meeting);
      } catch (err) {
        this.logger.warn(
          `room_finished handler failed for ${meeting.id}: ${(err as Error).message}`,
        );
      }
    }

    return { ok: true };
  }

  /** LiveKit may send protobuf numeric egress statuses in some SDK versions. */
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
}

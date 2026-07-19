import {
  Controller,
  Headers,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { LIVEKIT_DEV_SECRET } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from './entities';
import { MeetingService } from './services/meeting.service';
import { MeetingSessionService } from './services/meeting-session.service';
import { MeetingRecordingService } from './services/meeting-recording.service';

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
  ) {}

  @Post('livekit/webhook')
  async handleLivekitWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('authorization') authorization: string | undefined,
  ): Promise<{ ok: boolean }> {
    const raw =
      req.rawBody && req.rawBody.length > 0
        ? req.rawBody.toString('utf8')
        : typeof req.body === 'object' && req.body !== null
          ? JSON.stringify(req.body)
          : String(req.body ?? '');

    let event: {
      event: string;
      room?: { name: string };
      participant?: { identity: string };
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
      const key =
        this.config.get<string>('LIVEKIT_API_KEY') ?? 'devkey';
      const secret =
        this.config.get<string>('LIVEKIT_API_SECRET')?.trim() ||
        LIVEKIT_DEV_SECRET;
      const receiver = new WebhookReceiver(key, secret);
      event = await receiver.receive(raw, authorization ?? '');
    } catch (err) {
      this.logger.warn(
        `LiveKit webhook verify/parse fallback: ${(err as Error).message}`,
      );
      event = (req.body ?? {}) as typeof event;
      if (!event?.event && raw) {
        try {
          event = JSON.parse(raw) as typeof event;
        } catch {
          /* keep body fallback */
        }
      }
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

    const meeting = await this.meetingRepo.findOne({
      where: { livekitRoom: roomName },
    });
    if (!meeting) return { ok: true };

    if (event.event === 'participant_left' && event.participant?.identity) {
      const identity = event.participant.identity;
      if (identity.startsWith('guest-')) {
        const participantId = identity.slice('guest-'.length);
        await this.participantRepo
          .createQueryBuilder()
          .update()
          .set({ leftAt: new Date() })
          .where(
            'meeting_id = :mid AND id = :pid AND left_at IS NULL',
            { mid: meeting.id, pid: participantId },
          )
          .execute();
        await this.sessionService.removeParticipant(meeting.id, participantId);
      } else {
        await this.participantRepo
          .createQueryBuilder()
          .update()
          .set({ leftAt: new Date() })
          .where(
            'meeting_id = :mid AND user_id = :uid AND left_at IS NULL',
            { mid: meeting.id, uid: identity },
          )
          .execute();
        await this.sessionService.removeParticipant(meeting.id, identity);
      }

      const active = await this.sessionService.activeCount(meeting.id);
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

    if (event.event === 'room_finished' && meeting.status === 'live') {
      try {
        await this.meetingService.endAsSystem(meeting.id);
      } catch (err) {
        this.logger.warn(
          `room_finished end failed for ${meeting.id}: ${(err as Error).message}`,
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

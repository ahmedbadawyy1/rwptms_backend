import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ChatService } from './chat.service';
import { AttachmentService } from './attachment.service';
import { MeetingSessionService } from './meeting-session.service';
import { Inject, Optional } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Meeting } from '../entities';

@Injectable()
export class MeetingCleanupCronService {
  private readonly logger = new Logger(MeetingCleanupCronService.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly attachmentService: AttachmentService,
    private readonly sessionService: MeetingSessionService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @Optional()
    @Inject('COLLAB_SERVICE')
    private readonly collabClient?: ClientProxy,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async purgeGraceSessions(): Promise<void> {
    // Scan recently ended meetings for grace expiry
    const cutoff = new Date(Date.now() - 15 * 60_000);
    const ended = await this.meetingRepo
      .createQueryBuilder('m')
      .where('m.status = :status', { status: 'ended' })
      .andWhere('m.ended_at IS NOT NULL')
      .andWhere('m.ended_at > :cutoff', { cutoff })
      .getMany();

    for (const m of ended) {
      const session = await this.sessionService.get(m.id);
      if (!session?.purgeAt) continue;
      if (new Date(session.purgeAt).getTime() > Date.now()) continue;
      await this.sessionService.purge(m.id);
      if (this.collabClient) {
        try {
          await firstValueFrom(
            this.collabClient.send(NATS_PATTERNS.COLLAB.PURGE_MEETING, {
              meetingId: m.id,
              organizationId: m.organizationId,
            }),
          );
        } catch {
          /* ignore */
        }
      }
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async purgeAuditAndAttachments(): Promise<void> {
    const chatPurged = await this.chatService.purgeExpiredAudit();
    const attPurged = await this.attachmentService.purgeExpired();
    if (chatPurged || attPurged) {
      this.logger.log(
        `Cleanup: chatAudit=${chatPurged} attachments=${attPurged}`,
      );
    }
  }
}

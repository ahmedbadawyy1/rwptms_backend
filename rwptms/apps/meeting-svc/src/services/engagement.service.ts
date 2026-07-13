import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  Meeting,
  MeetingEngagementEvent,
  MeetingParticipant,
} from '../entities';
import type { EngagementEventType } from '../constants/meeting.enums';
import { MeetingSessionService } from './meeting-session.service';

@Injectable()
export class EngagementService {
  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingEngagementEvent)
    private readonly eventRepo: Repository<MeetingEngagementEvent>,
    private readonly sessionService: MeetingSessionService,
  ) {}

  async record(input: {
    meetingId: string;
    orgId: string;
    userId?: string | null;
    participantId?: string | null;
    eventType: EngagementEventType;
    emoji?: string | null;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }

    let participantId = input.participantId ?? null;
    if (!participantId && input.userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: input.userId },
      });
      participantId = p?.id ?? null;
    }

    if (participantId) {
      if (input.eventType === 'hand_raised') {
        await this.sessionService.setHandRaised(meeting.id, participantId, true);
      } else if (input.eventType === 'hand_lowered') {
        await this.sessionService.setHandRaised(meeting.id, participantId, false);
      }
    }

    const row = await this.eventRepo.save(
      this.eventRepo.create({
        meetingId: meeting.id,
        participantId,
        userId: input.userId ?? null,
        eventType: input.eventType,
        emoji: input.emoji ?? null,
        occurredAt: new Date(),
      }),
    );

    const session = await this.sessionService.get(meeting.id);
    return {
      id: row.id,
      eventType: row.eventType,
      emoji: row.emoji,
      occurredAt: row.occurredAt.toISOString(),
      handsRaised: session?.handsRaised ?? {},
    };
  }
}

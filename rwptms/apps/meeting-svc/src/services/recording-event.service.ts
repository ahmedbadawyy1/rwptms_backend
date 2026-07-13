import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { Meeting, MeetingParticipant, MeetingRecordingEvent } from '../entities';
import type { RecordingEventType } from '../constants/meeting.enums';
import { ChatService } from './chat.service';

@Injectable()
export class RecordingEventService {
  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingRecordingEvent)
    private readonly eventRepo: Repository<MeetingRecordingEvent>,
    private readonly chatService: ChatService,
  ) {}

  async record(input: {
    meetingId: string;
    orgId: string;
    userId?: string | null;
    participantId?: string | null;
    eventType: RecordingEventType;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Recording events only allowed while meeting is live',
      });
    }

    const last = await this.eventRepo.findOne({
      where: { meetingId: meeting.id },
      order: { occurredAt: 'DESC' },
    });
    if (
      input.eventType === 'recording_started' &&
      last?.eventType === 'recording_started'
    ) {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Recording already in progress',
      });
    }
    if (
      input.eventType === 'recording_stopped' &&
      last?.eventType !== 'recording_started'
    ) {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'No active recording to stop',
      });
    }

    let participantId = input.participantId ?? null;
    if (!participantId && input.userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: input.userId },
      });
      participantId = p?.id ?? null;
    }

    const row = await this.eventRepo.save(
      this.eventRepo.create({
        meetingId: meeting.id,
        actorUserId: input.userId ?? null,
        actorParticipantId: participantId,
        eventType: input.eventType,
        occurredAt: new Date(),
      }),
    );

    const label =
      input.eventType === 'recording_started'
        ? 'Recording started'
        : 'Recording stopped';
    await this.chatService.send({
      meetingId: meeting.id,
      orgId: input.orgId,
      userId: input.userId,
      participantId,
      body: label,
      messageType: 'system',
    });

    return {
      id: row.id,
      meetingId: row.meetingId,
      eventType: row.eventType,
      occurredAt: row.occurredAt.toISOString(),
      actorUserId: row.actorUserId,
      actorParticipantId: row.actorParticipantId,
    };
  }

  async list(meetingId: string, orgId: string): Promise<Record<string, unknown>[]> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: meetingId, organizationId: orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    const rows = await this.eventRepo.find({
      where: { meetingId },
      order: { occurredAt: 'ASC' },
    });
    return rows.map((r) => ({
      id: r.id,
      meetingId: r.meetingId,
      eventType: r.eventType,
      occurredAt: r.occurredAt.toISOString(),
      actorUserId: r.actorUserId,
      actorParticipantId: r.actorParticipantId,
    }));
  }
}

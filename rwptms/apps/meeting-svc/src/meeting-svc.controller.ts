import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from './entities';
import { MeetingService } from './services/meeting.service';
import type { CreateMeetingInput, UpdateMeetingInput } from './services/meeting.service';

@Controller()
export class MeetingSvcController {
  constructor(
    private readonly meetingService: MeetingService,
    @InjectRepository(Meeting) private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
  ) {}

  @MessagePattern(NATS_PATTERNS.MEETING.CREATE)
  create(
    @Payload()
    p: { userId: string; orgId: string } & CreateMeetingInput,
  ) {
    const { userId, orgId, ...input } = p;
    return this.meetingService.create(userId, orgId, input);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIST)
  list(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      filter?: 'upcoming' | 'past';
    },
  ) {
    return this.meetingService.list(p.userId, p.orgId, p.filter);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.GET)
  get(@Payload() p: { userId: string; orgId: string; meetingId: string }) {
    return this.meetingService.getById(p.meetingId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.UPDATE)
  update(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      patch: UpdateMeetingInput;
    },
  ) {
    return this.meetingService.update(
      p.meetingId,
      p.userId,
      p.orgId,
      p.patch,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.UPDATE_LINKS)
  updateLinks(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      patch: {
        linkedTaskIds?: string[];
        recordingUrl?: string | null;
        recordingDurationSec?: number | null;
      };
    },
  ) {
    return this.meetingService.updateLinks(
      p.meetingId,
      p.userId,
      p.orgId,
      p.patch,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CANCEL)
  cancel(@Payload() p: { userId: string; orgId: string; meetingId: string }) {
    return this.meetingService.cancel(p.meetingId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.ADD_PARTICIPANTS)
  addParticipants(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      userIds?: string[];
      emails?: string[];
    },
  ) {
    return this.meetingService.addParticipants(p.meetingId, p.userId, p.orgId, {
      userIds: p.userIds,
      emails: p.emails,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.REMOVE_PARTICIPANT)
  removeParticipant(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      participantId: string;
    },
  ) {
    return this.meetingService.removeParticipant(
      p.meetingId,
      p.userId,
      p.orgId,
      p.participantId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.REGENERATE_PASSCODE)
  regeneratePasscode(
    @Payload() p: { userId: string; orgId: string; meetingId: string },
  ) {
    return this.meetingService.regeneratePasscode(
      p.meetingId,
      p.userId,
      p.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.JOIN)
  join(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      passcode?: string;
    },
  ) {
    return this.meetingService.joinAuthenticated(
      p.meetingId,
      p.userId,
      p.orgId,
      p.passcode,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LEAVE)
  leave(@Payload() p: { userId: string; orgId: string; meetingId: string }) {
    return this.meetingService.leave(p.meetingId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.END)
  end(@Payload() p: { userId: string; orgId: string; meetingId: string }) {
    return this.meetingService.end(p.meetingId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.PUBLIC_PREVIEW)
  publicPreview(@Payload() p: { joinToken: string }) {
    return this.meetingService.getPublicPreview(p.joinToken);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.GUEST_JOIN)
  guestJoin(
    @Payload()
    p: {
      joinToken: string;
      displayName: string;
      email?: string;
      passcode?: string;
    },
  ) {
    return this.meetingService.guestJoin(p.joinToken, {
      displayName: p.displayName,
      email: p.email,
      passcode: p.passcode,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const meetings = await this.meetingRepo.find({ where: { organizationId: orgId } });
    const meetingIds = meetings.map((m) => m.id);
    const participants = meetingIds.length
      ? await this.participantRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    return { meetings, participants, exportedAt: new Date().toISOString() };
  }

  @MessagePattern(NATS_PATTERNS.MEETING.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const meetingIds = (
      await this.meetingRepo.find({ where: { organizationId: orgId }, select: ['id'] })
    ).map((m) => m.id);
    if (meetingIds.length > 0) {
      await this.participantRepo.delete({ meetingId: In(meetingIds) });
    }
    const result = await this.meetingRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      meetingsRemoved: result.affected ?? 0,
    };
  }
}

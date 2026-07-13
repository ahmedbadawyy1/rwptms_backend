import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import {
  Meeting,
  MeetingAttachment,
  MeetingChatAudit,
  MeetingEngagementEvent,
  MeetingParticipant,
  MeetingRecordingEvent,
} from './entities';
import { MeetingService } from './services/meeting.service';
import type { CreateMeetingInput, UpdateMeetingInput } from './services/meeting.service';
import { ChatService } from './services/chat.service';
import { RecordingEventService } from './services/recording-event.service';
import { EngagementService } from './services/engagement.service';
import { AttachmentService } from './services/attachment.service';
import { ExportService } from './services/export.service';
import { WhiteboardBridgeService } from './services/whiteboard-bridge.service';

@Controller()
export class MeetingSvcController {
  constructor(
    private readonly meetingService: MeetingService,
    private readonly chatService: ChatService,
    private readonly recordingEventService: RecordingEventService,
    private readonly engagementService: EngagementService,
    private readonly attachmentService: AttachmentService,
    private readonly exportService: ExportService,
    private readonly whiteboardBridge: WhiteboardBridgeService,
    @InjectRepository(Meeting) private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingAttachment)
    private readonly attachmentRepo: Repository<MeetingAttachment>,
    @InjectRepository(MeetingChatAudit)
    private readonly chatAuditRepo: Repository<MeetingChatAudit>,
    @InjectRepository(MeetingRecordingEvent)
    private readonly recordingRepo: Repository<MeetingRecordingEvent>,
    @InjectRepository(MeetingEngagementEvent)
    private readonly engagementRepo: Repository<MeetingEngagementEvent>,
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

  @MessagePattern(NATS_PATTERNS.MEETING.CHECK_ORG_FEATURE)
  checkOrgFeature(
    @Payload() p: { orgId?: string; joinToken?: string; featureKey: string },
  ) {
    return this.meetingService.checkOrgFeature(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CHAT_SEND)
  chatSend(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
      displayName?: string | null;
      body: string;
      messageType?: 'text' | 'system' | 'attachment';
      attachmentId?: string | null;
    },
  ) {
    return this.chatService.send(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CHAT_HISTORY)
  chatHistory(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      limit?: number;
    },
  ) {
    return this.chatService.history(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CHAT_EXPORT)
  chatExport(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId: string;
      format?: 'md' | 'txt';
      delivery?: 'download' | 'email';
      recipients?: string[];
      extraRecipients?: string[];
    },
  ) {
    return this.exportService.exportChat(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_EVENT)
  recordingEvent(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId?: string | null;
      participantId?: string | null;
      eventType: 'recording_started' | 'recording_stopped';
    },
  ) {
    return this.recordingEventService.record(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_EVENTS_LIST)
  recordingEventsList(
    @Payload() p: { meetingId: string; orgId: string },
  ) {
    return this.recordingEventService.list(p.meetingId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.ENGAGEMENT_EVENT)
  engagementEvent(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId?: string | null;
      participantId?: string | null;
      eventType: 'reaction' | 'hand_raised' | 'hand_lowered';
      emoji?: string | null;
    },
  ) {
    return this.engagementService.record(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.ATTACHMENT_PRESIGN)
  attachmentPresign(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    },
  ) {
    return this.attachmentService.presign(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.ATTACHMENT_COMPLETE)
  attachmentComplete(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      attachmentId: string;
    },
  ) {
    return this.attachmentService.complete(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.ATTACHMENT_DOWNLOAD)
  attachmentDownload(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
      attachmentId: string;
    },
  ) {
    return this.attachmentService.download(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_CREATE)
  whiteboardCreate(
    @Payload()
    p: {
      meetingId?: string;
      orgId?: string;
      userId?: string;
      joinToken?: string;
      participantId?: string;
      guest?: boolean;
    },
  ) {
    if (p.joinToken || p.guest) {
      return this.whiteboardBridge.guestWhiteboardToken(
        p.joinToken!,
        p.participantId,
      );
    }
    return this.whiteboardBridge.createOrGetWhiteboard({
      meetingId: p.meetingId!,
      orgId: p.orgId!,
      userId: p.userId!,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_GET)
  whiteboardGet(
    @Payload() p: { meetingId: string; orgId: string; userId: string },
  ) {
    return this.whiteboardBridge.getWhiteboard(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_TOKEN)
  liveDocToken(
    @Payload()
    p: {
      meetingId?: string;
      orgId?: string;
      userId?: string;
      joinToken?: string;
      participantId?: string;
    },
  ) {
    return this.whiteboardBridge.liveDocToken(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_EXPORT)
  liveDocExport(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId: string;
      format?: 'md' | 'txt' | 'docx' | 'pdf';
      delivery?: 'download' | 'email';
      recipients?: string[];
      extraRecipients?: string[];
      joinToken?: string;
    },
  ) {
    if (p.joinToken && !p.userId) {
      return this.exportService.guestDownloadLiveDoc(p.joinToken);
    }
    return this.exportService.exportLiveDoc(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_DISCARD)
  liveDocDiscard(
    @Payload() p: { meetingId: string; orgId: string; userId: string },
  ) {
    return this.exportService.discardLiveDoc(p.meetingId, p.orgId, p.userId);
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
    const attachments = meetingIds.length
      ? await this.attachmentRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const chatAudit = meetingIds.length
      ? await this.chatAuditRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const recordingEvents = meetingIds.length
      ? await this.recordingRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const engagementEvents = meetingIds.length
      ? await this.engagementRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    return {
      meetings,
      participants,
      attachments,
      chatAudit,
      recordingEvents,
      engagementEvents,
      exportedAt: new Date().toISOString(),
    };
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
      await this.attachmentRepo.delete({ meetingId: In(meetingIds) });
      await this.chatAuditRepo.delete({ meetingId: In(meetingIds) });
      await this.recordingRepo.delete({ meetingId: In(meetingIds) });
      await this.engagementRepo.delete({ meetingId: In(meetingIds) });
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

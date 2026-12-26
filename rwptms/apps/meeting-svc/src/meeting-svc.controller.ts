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
  MeetingModerationEvent,
  MeetingParticipant,
  MeetingRecording,
  MeetingRecordingEvent,
} from './entities';
import { MeetingService } from './services/meeting.service';
import type {
  CreateInstantMeetingInput,
  CreateMeetingInput,
  CreatePublicInstantInput,
  CreatePublicScheduledInput,
  UpdateMeetingInput,
} from './services/meeting.service';
import type { OrgMeetPolicyPatch } from './services/org-meet-policy.service';
import { ChatService } from './services/chat.service';
import { RecordingEventService } from './services/recording-event.service';
import { EngagementService } from './services/engagement.service';
import { AttachmentService } from './services/attachment.service';
import { ExportService } from './services/export.service';
import { WhiteboardBridgeService } from './services/whiteboard-bridge.service';
import { WhiteboardPermissionService } from './services/whiteboard-permission.service';
import { LiveDocPermissionService } from './services/live-doc-permission.service';
import { MeetingRecordingService } from './services/meeting-recording.service';
import { MeetingModerationService } from './services/meeting-moderation.service';
import { MeetingScreenShareService } from './services/meeting-screen-share.service';
import { MeetingCohostService } from './services/meeting-cohost.service';
import { MeetingReactionsService } from './services/meeting-reactions.service';
import { TaskioMeetService } from './services/taskio-meet.service';
import { MeetingBreakoutService } from './services/meeting-breakout.service';
import { MeetingPollsService } from './services/meeting-polls.service';
import type {
  AnswerQuestionInput,
  CreatePollInput,
  PollAccess,
  SubmitQuestionInput,
  VotePollInput,
} from './services/meeting-polls.service';
import type {
  BreakoutAccess,
  BreakoutBroadcastInput,
  BreakoutCreateInput,
  BreakoutMoveInput,
} from './services/meeting-breakout.service';
import {
  MeetingTranscriptionService,
  type TranscriptSegmentInput,
} from './services/meeting-transcription.service';
import type { ScreenSharePolicy } from './constants/meeting.enums';
import type { JoinIdentityContext } from './services/meeting-identity.service';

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
    private readonly whiteboardPermission: WhiteboardPermissionService,
    private readonly liveDocPermission: LiveDocPermissionService,
    private readonly meetingRecordingService: MeetingRecordingService,
    private readonly meetingModerationService: MeetingModerationService,
    private readonly meetingScreenShareService: MeetingScreenShareService,
    private readonly meetingCohostService: MeetingCohostService,
    private readonly meetingReactionsService: MeetingReactionsService,
    private readonly taskioMeetService: TaskioMeetService,
    private readonly transcriptionService: MeetingTranscriptionService,
    private readonly breakoutService: MeetingBreakoutService,
    private readonly pollsService: MeetingPollsService,
    @InjectRepository(Meeting) private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingAttachment)
    private readonly attachmentRepo: Repository<MeetingAttachment>,
    @InjectRepository(MeetingChatAudit)
    private readonly chatAuditRepo: Repository<MeetingChatAudit>,
    @InjectRepository(MeetingRecordingEvent)
    private readonly recordingRepo: Repository<MeetingRecordingEvent>,
    @InjectRepository(MeetingRecording)
    private readonly recordingSessionRepo: Repository<MeetingRecording>,
    @InjectRepository(MeetingEngagementEvent)
    private readonly engagementRepo: Repository<MeetingEngagementEvent>,
    @InjectRepository(MeetingModerationEvent)
    private readonly moderationRepo: Repository<MeetingModerationEvent>,
  ) {}

  @MessagePattern(NATS_PATTERNS.MEETING.CREATE_INSTANT)
  createInstant(
    @Payload()
    p: { userId: string; orgId: string } & CreateInstantMeetingInput,
  ) {
    const { userId, orgId, ...input } = p;
    return this.meetingService.createInstant(userId, orgId, input);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CREATE_PUBLIC_INSTANT)
  createPublicInstant(
    @Payload() p: CreatePublicInstantInput,
  ) {
    return this.meetingService.createPublicInstant(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.CREATE_PUBLIC_SCHEDULED)
  createPublicScheduled(@Payload() p: CreatePublicScheduledInput) {
    return this.meetingService.createPublicScheduled(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_LIST_MINE)
  meetListMine(
    @Payload() p: { taskioIdentityId: string; filter?: 'upcoming' | 'past' },
  ) {
    return this.taskioMeetService.listMine(p.taskioIdentityId, p.filter);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_CREATE_INSTANT)
  meetCreateInstant(
    @Payload()
    p: { taskioIdentityId: string } & import('./services/taskio-meet.service').MeetCreateInstantInput,
  ) {
    const { taskioIdentityId, ...input } = p;
    return this.taskioMeetService.createInstant(taskioIdentityId, input);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_CREATE_SCHEDULED)
  meetCreateScheduled(
    @Payload()
    p: {
      taskioIdentityId: string;
    } & import('./services/taskio-meet.service').MeetCreateScheduledInput,
  ) {
    const { taskioIdentityId, ...input } = p;
    return this.taskioMeetService.createScheduled(taskioIdentityId, input);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_JOIN)
  meetJoin(
    @Payload()
    p: {
      joinToken: string;
      identityContext: JoinIdentityContext;
      passcode?: string;
      displayName?: string;
      email?: string;
      callerKey?: string;
    },
  ) {
    return this.taskioMeetService.join(p.joinToken, p.identityContext, {
      passcode: p.passcode,
      displayName: p.displayName,
      email: p.email,
      callerKey: p.callerKey,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_ENSURE_LOCAL_IDENTITY)
  meetEnsureLocalIdentity(
    @Payload()
    p: {
      workspaceUserId: string;
      email?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
  ) {
    return this.taskioMeetService.ensureLocalIdentity(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_GET_IDENTITY)
  meetGetIdentity(@Payload() p: { taskioIdentityId: string }) {
    return this.taskioMeetService.getIdentity(p.taskioIdentityId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_UPSERT_OIDC_IDENTITY)
  meetUpsertOidcIdentity(
    @Payload()
    p: {
      provider: 'GOOGLE' | 'MICROSOFT';
      providerSubject: string;
      email?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
  ) {
    return this.taskioMeetService.upsertOidcIdentity(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.HOST_CLAIM)
  hostClaim(
    @Payload()
    p: { joinToken: string; hostSecret: string; displayName?: string },
  ) {
    return this.meetingService.hostClaim(p.joinToken, {
      hostSecret: p.hostSecret,
      displayName: p.displayName,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RESOLVE_CODE)
  resolveCode(
    @Payload() p: { userId: string; orgId: string; code: string },
  ) {
    return this.meetingService.resolveCodeForMember(p.userId, p.orgId, p.code);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.JOIN_BY_CODE)
  joinByCode(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      code: string;
      passcode?: string;
      mode?: 'auto' | 'switch' | 'additional';
      device?: { label?: string; platform?: string };
      callerKey?: string;
    },
  ) {
    return this.meetingService.joinByCodeAuthenticated(p.userId, p.orgId, p.code, {
      passcode: p.passcode,
      mode: p.mode,
      callerKey: p.callerKey ?? `user:${p.userId}`,
      device: p.device as
        | { label?: string; platform?: 'web' | 'ios' | 'android' | 'desktop' | 'unknown' }
        | undefined,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.GET_ORG_MEET_POLICY)
  getOrgMeetPolicy(@Payload() p: { orgId: string }) {
    return this.meetingService.getOrgMeetPolicy(p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.PATCH_ORG_MEET_POLICY)
  patchOrgMeetPolicy(
    @Payload() p: { orgId: string; patch: OrgMeetPolicyPatch },
  ) {
    return this.meetingService.patchOrgMeetPolicy(p.orgId, p.patch);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WAITING_LIST)
  waitingList(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingService.listWaiting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.hostSecret,
      p.taskioIdentityId,
      p.participantId,
      p.sessionSecret,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WAITING_ADMIT)
  waitingAdmit(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      ticketId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingService.admitWaiting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.ticketId,
      p.hostSecret,
      p.taskioIdentityId,
      p.participantId,
      p.sessionSecret,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WAITING_DENY)
  waitingDeny(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      ticketId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingService.denyWaiting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.ticketId,
      p.hostSecret,
      p.taskioIdentityId,
      p.participantId,
      p.sessionSecret,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WAITING_ADMIT_ALL)
  waitingAdmitAll(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingService.admitAllWaiting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.hostSecret,
      p.taskioIdentityId,
      p.participantId,
      p.sessionSecret,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WAITING_POLL)
  waitingPoll(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      code?: string;
      ticketId: string;
      ticketSecret?: string;
    },
  ) {
    return this.meetingService.pollWaiting(
      p.meetingId ?? '',
      p.ticketId,
      p.joinToken,
      p.code,
      p.ticketSecret,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LOCK)
  lockMeeting(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingService.lockMeeting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.hostSecret,
      p.taskioIdentityId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.UNLOCK)
  unlockMeeting(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingService.unlockMeeting(
      p.meetingId,
      p.userId,
      p.orgId,
      p.hostSecret,
      p.taskioIdentityId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_KICK)
  moderationKick(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      participantId?: string;
      identity?: string;
      ban?: boolean;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingModerationService.kickParticipant(
      p.meetingId,
      p.orgId,
      p.userId,
      p.participantId ?? '',
      {
        hostSecret: p.hostSecret,
        taskioIdentityId: p.taskioIdentityId,
        orgId: p.orgId,
        userId: p.userId,
        identity: p.identity,
        ban: p.ban === true,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_BANS_LIST)
  moderationBansList(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingModerationService.listBans(p.meetingId, p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_UNBAN)
  moderationUnban(
    @Payload()
    p: {
      meetingId: string;
      banId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingModerationService.unban(p.meetingId, p.banId, p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.COHOST_ADD)
  cohostAdd(
    @Payload()
    p: {
      meetingId: string;
      participantId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingCohostService.promote(p.meetingId, p.participantId, p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.COHOST_REMOVE)
  cohostRemove(
    @Payload()
    p: {
      meetingId: string;
      participantId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
    },
  ) {
    return this.meetingCohostService.demote(p.meetingId, p.participantId, p);
  }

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
  cancel(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      scope?: 'this' | 'series';
    },
  ) {
    return this.meetingService.cancel(p.meetingId, p.userId, p.orgId, p.scope);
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
      mode?: 'auto' | 'switch' | 'additional';
      device?: { label?: string; platform?: string };
      callerKey?: string;
    },
  ) {
    return this.meetingService.joinAuthenticated(
      p.meetingId,
      p.userId,
      p.orgId,
      {
        passcode: p.passcode,
        callerKey: p.callerKey ?? `user:${p.userId}`,
        mode: p.mode,
        device: p.device as
          | { label?: string; platform?: 'web' | 'ios' | 'android' | 'desktop' | 'unknown' }
          | undefined,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.TOKEN_REFRESH)
  tokenRefresh(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      sessionId: string;
    },
  ) {
    return this.meetingService.refreshLivekitToken({
      meetingId: p.meetingId,
      orgId: p.orgId,
      userId: p.userId,
      sessionId: p.sessionId,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MEET_TOKEN_REFRESH)
  meetTokenRefresh(
    @Payload()
    p: {
      meetingId: string;
      taskioIdentityId: string;
      sessionId?: string;
    },
  ) {
    return this.meetingService.refreshLivekitToken({
      meetingId: p.meetingId,
      taskioIdentityId: p.taskioIdentityId,
      sessionId: p.sessionId,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.PUBLIC_TOKEN_REFRESH)
  publicTokenRefresh(
    @Payload()
    p: {
      joinToken: string;
      participantId?: string;
      sessionSecret?: string;
      ticketId?: string;
      ticketSecret?: string;
      hostSecret?: string;
      guestDeviceToken?: string;
    },
  ) {
    return this.meetingService.refreshLivekitToken({
      joinToken: p.joinToken,
      participantId: p.participantId,
      sessionSecret: p.sessionSecret,
      ticketId: p.ticketId,
      ticketSecret: p.ticketSecret,
      hostSecret: p.hostSecret,
      guestDeviceToken: p.guestDeviceToken,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SESSIONS_ME)
  sessionsMe(
    @Payload() p: { userId: string; orgId: string; meetingId: string },
  ) {
    return this.meetingService.getMyDeviceSessions(
      p.meetingId,
      p.userId,
      p.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SESSION_LEAVE)
  sessionLeave(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      sessionId: string;
    },
  ) {
    return this.meetingService.leaveDeviceSession(
      p.meetingId,
      p.userId,
      p.orgId,
      p.sessionId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SESSION_PING)
  sessionPing(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      meetingId: string;
      sessionId: string;
      micEnabled?: boolean;
      cameraEnabled?: boolean;
      speakerEnabled?: boolean;
    },
  ) {
    return this.meetingService.pingDeviceSession(
      p.meetingId,
      p.userId,
      p.orgId,
      p.sessionId,
      {
        micEnabled: p.micEnabled,
        cameraEnabled: p.cameraEnabled,
        speakerEnabled: p.speakerEnabled,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LEAVE)
  leave(@Payload() p: { userId: string; orgId: string; meetingId: string }) {
    return this.meetingService.leave(p.meetingId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.TELEMETRY)
  telemetry(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
      hostSecret?: string;
      ttfmMs?: number;
      reconnects?: number;
    },
  ) {
    return this.meetingService.recordTelemetry(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.END)
  end(
    @Payload()
    p: {
      userId?: string;
      orgId?: string;
      meetingId: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingService.end(
      p.meetingId,
      p.userId,
      p.orgId,
      p.hostSecret,
      p.taskioIdentityId,
      p.participantId,
      p.sessionSecret,
    );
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
      callerKey?: string;
      guestDeviceToken?: string;
    },
  ) {
    return this.meetingService.guestJoin(p.joinToken, {
      displayName: p.displayName,
      email: p.email,
      passcode: p.passcode,
      callerKey: p.callerKey,
      guestDeviceToken: p.guestDeviceToken,
    });
  }

  @MessagePattern(NATS_PATTERNS.MEETING.PUBLIC_PREVIEW_BY_CODE)
  publicPreviewByCode(@Payload() p: { code: string }) {
    return this.meetingService.getPublicPreviewByCode(p.code);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.GUEST_JOIN_BY_CODE)
  guestJoinByCode(
    @Payload()
    p: {
      code: string;
      displayName: string;
      email?: string;
      passcode?: string;
      callerKey?: string;
      guestDeviceToken?: string;
    },
  ) {
    return this.meetingService.guestJoinByCode(p.code, {
      displayName: p.displayName,
      email: p.email,
      passcode: p.passcode,
      callerKey: p.callerKey,
      guestDeviceToken: p.guestDeviceToken,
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
      replyTo?: string | null;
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
      format?: 'md' | 'txt' | 'docx' | 'pdf';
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

  @MessagePattern(NATS_PATTERNS.MEETING.TRANSCRIPTION_START)
  transcriptionStart(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
    },
  ) {
    return this.transcriptionService.start(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.TRANSCRIPTION_STOP)
  transcriptionStop(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
    },
  ) {
    return this.transcriptionService.stop(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.TRANSCRIPT_GET)
  transcriptGet(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.transcriptionService.getTranscript(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.TRANSCRIPT_INGEST)
  transcriptIngest(
    @Payload()
    p: TranscriptSegmentInput & {
      meetingId: string;
      serviceKey?: string;
    },
  ) {
    return this.transcriptionService.ingestSegment(p.meetingId, p.serviceKey, p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MINUTES_GET)
  minutesGet(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.transcriptionService.getMinutes(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MINUTES_REGENERATE)
  minutesRegenerate(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
    },
  ) {
    return this.transcriptionService.regenerateMinutes(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_START)
  recordingStart(
    @Payload() p: { meetingId: string; orgId: string; userId: string },
  ) {
    return this.meetingRecordingService.start(p.meetingId, p.orgId, p.userId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_STOP)
  recordingStop(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId: string;
      recordingId?: string;
    },
  ) {
    return this.meetingRecordingService.stop(
      p.meetingId,
      p.orgId,
      p.userId,
      p.recordingId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_LIST)
  recordingList(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.meetingRecordingService.list(
      p.meetingId,
      p.orgId,
      p.userId,
      p.participantId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_GET)
  recordingGet(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      recordingId: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.meetingRecordingService.get(
      p.meetingId,
      p.orgId,
      p.recordingId,
      p.userId,
      p.participantId,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.RECORDING_DOWNLOAD)
  recordingDownload(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      recordingId: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.meetingRecordingService.download(
      p.meetingId,
      p.orgId,
      p.recordingId,
      p.userId,
      p.participantId,
    );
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

  @MessagePattern(NATS_PATTERNS.MEETING.HANDS_SET)
  handsSet(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
      raised: boolean;
    },
  ) {
    return this.meetingReactionsService.setHand(p, p.raised === true);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.HANDS_LOWER_ALL)
  handsLowerAll(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
    },
  ) {
    return this.meetingReactionsService.lowerAll(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.REACTION_SEND)
  reactionSend(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
      emoji: string;
    },
  ) {
    return this.meetingReactionsService.sendReaction(p, p.emoji);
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

  @MessagePattern(NATS_PATTERNS.MEETING.ATTACHMENT_LIST)
  attachmentList(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.attachmentService.listByMeeting(p);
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

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_PERMISSIONS)
  whiteboardPermissions(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.whiteboardPermission.getPermissions(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_WRITE_REQUEST)
  whiteboardWriteRequest(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
      displayName?: string;
    },
  ) {
    return this.whiteboardPermission.requestWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_GRANT_WRITE)
  whiteboardGrantWrite(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      hostUserId: string;
      participantId: string;
    },
  ) {
    return this.whiteboardPermission.grantWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_REVOKE_WRITE)
  whiteboardRevokeWrite(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      hostUserId: string;
      participantId: string;
    },
  ) {
    return this.whiteboardPermission.revokeWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.WHITEBOARD_CAN_WRITE)
  whiteboardCanWrite(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.whiteboardPermission.canWrite(p);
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

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_PERMISSIONS)
  liveDocPermissions(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.liveDocPermission.getPermissions(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_WRITE_REQUEST)
  liveDocWriteRequest(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
      displayName?: string;
    },
  ) {
    return this.liveDocPermission.requestWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_GRANT_WRITE)
  liveDocGrantWrite(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      hostUserId: string;
      participantId: string;
    },
  ) {
    return this.liveDocPermission.grantWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_REVOKE_WRITE)
  liveDocRevokeWrite(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      hostUserId: string;
      participantId: string;
    },
  ) {
    return this.liveDocPermission.revokeWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.LIVE_DOC_CAN_WRITE)
  liveDocCanWrite(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string | null;
      participantId?: string | null;
    },
  ) {
    return this.liveDocPermission.canWrite(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_GET)
  moderationGet(
    @Payload()
    p: { meetingId: string; orgId: string; userId?: string | null },
  ) {
    return this.meetingModerationService.getState(p.meetingId, p.orgId, p.userId);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_MUTE_ALL)
  moderationMuteAll(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      allowParticipantsToUnmute: boolean;
    },
  ) {
    return this.meetingModerationService.muteAll(
      p.meetingId,
      p.orgId,
      p.userId,
      p.allowParticipantsToUnmute,
      {
        hostSecret: p.hostSecret,
        taskioIdentityId: p.taskioIdentityId,
        orgId: p.orgId,
        userId: p.userId,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_ALLOW_UNMUTE)
  moderationAllowUnmute(
    @Payload()
    p: {
      meetingId: string;
      orgId: string;
      userId: string;
      allowed: boolean;
    },
  ) {
    return this.meetingModerationService.allowUnmute(
      p.meetingId,
      p.orgId,
      p.userId,
      p.allowed,
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_MUTE_PARTICIPANT)
  moderationMuteParticipant(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      identity?: string;
      lockUnmute?: boolean;
    },
  ) {
    return this.meetingModerationService.muteParticipant(
      p.meetingId,
      p.orgId,
      p.userId,
      p.participantId,
      p.lockUnmute,
      {
        hostSecret: p.hostSecret,
        taskioIdentityId: p.taskioIdentityId,
        orgId: p.orgId,
        userId: p.userId,
        identity: p.identity,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.MODERATION_UNMUTE_PARTICIPANT)
  moderationUnmuteParticipant(
    @Payload()
    p: {
      meetingId: string;
      orgId?: string;
      userId?: string;
      hostSecret?: string;
      taskioIdentityId?: string;
      participantId?: string;
      identity?: string;
    },
  ) {
    return this.meetingModerationService.unmuteParticipant(
      p.meetingId,
      p.orgId,
      p.userId,
      p.participantId,
      {
        hostSecret: p.hostSecret,
        taskioIdentityId: p.taskioIdentityId,
        orgId: p.orgId,
        userId: p.userId,
        identity: p.identity,
      },
    );
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SCREEN_SHARE_CLAIM)
  screenShareClaim(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
      sessionId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingScreenShareService.claim(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SCREEN_SHARE_RELEASE)
  screenShareRelease(
    @Payload()
    p: {
      meetingId?: string;
      joinToken?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
      sessionId?: string;
      participantId?: string;
      sessionSecret?: string;
    },
  ) {
    return this.meetingScreenShareService.release(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SCREEN_SHARE_STOP)
  screenShareStop(
    @Payload()
    p: {
      meetingId?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
    },
  ) {
    return this.meetingScreenShareService.stopByHost(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.SCREEN_SHARE_POLICY)
  screenSharePolicy(
    @Payload()
    p: {
      meetingId?: string;
      orgId?: string;
      userId?: string;
      taskioIdentityId?: string;
      hostSecret?: string;
      screenSharePolicy?: ScreenSharePolicy;
      allowScreenShareTakeover?: boolean;
    },
  ) {
    return this.meetingScreenShareService.patchPolicy(p, {
      screenSharePolicy: p.screenSharePolicy,
      allowScreenShareTakeover: p.allowScreenShareTakeover,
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
    const attachments = meetingIds.length
      ? await this.attachmentRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const chatAudit = meetingIds.length
      ? await this.chatAuditRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const recordingEvents = meetingIds.length
      ? await this.recordingRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const recordings = meetingIds.length
      ? await this.recordingSessionRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const engagementEvents = meetingIds.length
      ? await this.engagementRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    const moderationEvents = meetingIds.length
      ? await this.moderationRepo.find({ where: { meetingId: In(meetingIds) } })
      : [];
    return {
      meetings,
      participants,
      attachments,
      chatAudit,
      recordingEvents,
      recordings,
      engagementEvents,
      moderationEvents,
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
      await this.recordingSessionRepo.delete({ meetingId: In(meetingIds) });
      await this.engagementRepo.delete({ meetingId: In(meetingIds) });
      await this.moderationRepo.delete({ meetingId: In(meetingIds) });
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

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_CREATE)
  breakoutCreate(@Payload() p: BreakoutCreateInput) {
    return this.breakoutService.create(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_GET)
  breakoutGet(@Payload() p: BreakoutAccess) {
    return this.breakoutService.get(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_OPEN)
  breakoutOpen(@Payload() p: BreakoutAccess) {
    return this.breakoutService.open(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_MOVE)
  breakoutMove(@Payload() p: BreakoutMoveInput) {
    return this.breakoutService.move(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_BROADCAST)
  breakoutBroadcast(@Payload() p: BreakoutBroadcastInput) {
    return this.breakoutService.broadcast(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_CLOSE)
  breakoutClose(@Payload() p: BreakoutAccess) {
    return this.breakoutService.close(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.BREAKOUT_RETURN)
  breakoutReturn(@Payload() p: BreakoutAccess) {
    return this.breakoutService.returnToMain(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.POLL_CREATE)
  pollCreate(@Payload() p: CreatePollInput) {
    return this.pollsService.createPoll(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.POLL_LIST)
  pollList(@Payload() p: PollAccess) {
    return this.pollsService.listPolls(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.POLL_LAUNCH)
  pollLaunch(@Payload() p: PollAccess & { pollId: string }) {
    return this.pollsService.launchPoll(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.POLL_CLOSE)
  pollClose(@Payload() p: PollAccess & { pollId: string }) {
    return this.pollsService.closePoll(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.POLL_VOTE)
  pollVote(@Payload() p: VotePollInput) {
    return this.pollsService.vote(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.QUESTION_SUBMIT)
  questionSubmit(@Payload() p: SubmitQuestionInput) {
    return this.pollsService.submitQuestion(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.QUESTION_LIST)
  questionList(@Payload() p: PollAccess) {
    return this.pollsService.listQuestions(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.QUESTION_UPVOTE)
  questionUpvote(@Payload() p: PollAccess & { questionId: string }) {
    return this.pollsService.upvoteQuestion(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.QUESTION_ANSWER)
  questionAnswer(@Payload() p: AnswerQuestionInput) {
    return this.pollsService.answerQuestion(p);
  }

  @MessagePattern(NATS_PATTERNS.MEETING.QUESTION_DISMISS)
  questionDismiss(@Payload() p: PollAccess & { questionId: string }) {
    return this.pollsService.dismissQuestion(p);
  }
}

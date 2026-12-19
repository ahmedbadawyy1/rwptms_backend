import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  NATS_PATTERNS,
  CurrentUser,
  type IAuthUser,
  RequiresFeature,
  EntitlementGuard,
  FeatureKey,
} from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import {
  AllowUnmuteDto,
  AttachmentPresignDto,
  EngagementEventDto,
  ExportMeetingContentDto,
  LiveDocGrantWriteDto,
  LiveDocWriteRequestDto,
  ModerateParticipantDto,
  MuteAllDto,
  RecordingEventDto,
  SendMeetingChatDto,
  SendMeetingReactionDto,
  SetMeetingHandDto,
  StopRecordingDto,
  BroadcastBreakoutDto,
  CreateBreakoutsDto,
  MoveBreakoutDto,
  AnswerMeetingQuestionDto,
  CreateMeetingPollDto,
  SubmitMeetingQuestionDto,
  VoteMeetingPollDto,
} from './dto/meeting-features.dto';

@ApiTags('Meetings — Collaboration')
@ApiBearerAuth('access-token')
@ApiEntitlementForbiddenResponse()
@Controller({ path: 'meetings', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.COLLAB_MEETINGS)
export class MeetingFeaturesController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  // ── Chat ──────────────────────────────────────────────────────────────────

  @Post(':id/chat')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_CHAT)
  @ApiOperation({ summary: 'Send in-meeting chat message' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Message appended to live session' })
  async sendChat(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: SendMeetingChatDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHAT_SEND, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        body: body.body,
        replyTo: body.replyTo,
        messageType: 'text',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/chat')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_CHAT)
  @ApiOperation({ summary: 'Get in-session chat history (late joiners)' })
  async chatHistory(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Query('limit') limit: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHAT_HISTORY, {
        meetingId,
        orgId: user.orgId,
        limit: limit ? Number(limit) : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/chat/export')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_CHAT)
  @ApiOperation({ summary: 'Export chat to download or email' })
  async exportChat(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ExportMeetingContentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHAT_EXPORT, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        format: body.format ?? 'pdf',
        delivery: body.delivery,
        recipients: body.recipients,
        extraRecipients: body.extraRecipients,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Recording audit ───────────────────────────────────────────────────────

  @Post(':id/recording-events')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING_LOCAL)
  @ApiOperation({
    summary: 'Log local (host-device) recording started/stopped',
    description:
      'Approach A — browser/MediaRecorder on the host device. Requires collab.meetings.recording.local.',
  })
  async recordingEvent(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: RecordingEventDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_EVENT, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        eventType: body.eventType,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/recording-events')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING_LOCAL)
  @ApiOperation({ summary: 'List local recording audit events' })
  async listRecordingEvents(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_EVENTS_LIST, {
        meetingId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/recordings/start')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({
    summary: 'Start cloud meeting recording',
    description:
      'Approach B — LiveKit Egress server archive. Requires collab.meetings.recording (Enterprise).',
  })
  async startRecording(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_START, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/recordings/stop')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'Stop cloud meeting recording' })
  async stopRecording(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: StopRecordingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_STOP, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        recordingId: body.recordingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/recordings')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'List cloud meeting recordings' })
  async listRecordings(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_LIST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/recordings/:recordingId')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'Get a cloud meeting recording' })
  async getRecording(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('recordingId', ParseUUIDPipe) recordingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        recordingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/recordings/:recordingId/download')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'Get a short-lived recording download URL' })
  async downloadRecording(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('recordingId', ParseUUIDPipe) recordingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RECORDING_DOWNLOAD, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        recordingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Reactions / raise hand ────────────────────────────────────────────────

  @Post(':id/engagement-events')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_REACTIONS)
  @ApiOperation({
    summary: 'Optional analytics log for reactions / raise-hand (LiveKit data channel is primary)',
  })
  async engagementEvent(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: EngagementEventDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ENGAGEMENT_EVENT, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        eventType: body.eventType,
        emoji: body.emoji,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/hands')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_REACTIONS)
  @ApiOperation({ summary: 'Raise or lower your hand' })
  async setHand(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: SetMeetingHandDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_SET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        raised: body.raised,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/hands/lower-all')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_REACTIONS)
  @ApiOperation({ summary: 'Lower every raised hand (host/co-host)' })
  async lowerAllHands(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_LOWER_ALL, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/reactions')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_REACTIONS)
  @ApiOperation({ summary: 'Send an in-meeting reaction' })
  async sendReaction(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: SendMeetingReactionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.REACTION_SEND, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        emoji: body.emoji,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Attachments ───────────────────────────────────────────────────────────

  @Post(':id/attachments/presign')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS)
  @ApiOperation({ summary: 'Get pre-signed upload URL for meeting attachment' })
  async attachmentPresign(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: AttachmentPresignDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_PRESIGN, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/attachments/:attachmentId/complete')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS)
  @ApiOperation({ summary: 'Confirm upload and trigger scan + chat announcement' })
  async attachmentComplete(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_COMPLETE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        attachmentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/attachments')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS)
  @ApiOperation({
    summary: 'List meeting attachments (live participants — refresh / sync)',
  })
  async attachmentList(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_LIST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/attachments/:attachmentId')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS)
  @ApiOperation({ summary: 'Get time-limited download URL (live participants only)' })
  async attachmentDownload(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_DOWNLOAD, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        attachmentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Whiteboard ────────────────────────────────────────────────────────────

  @Post(':id/whiteboard')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({ summary: 'Create or get whiteboard + collab WebSocket token' })
  async createWhiteboard(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_CREATE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/whiteboard')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({ summary: 'Get whiteboard metadata + collab token' })
  async getWhiteboard(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/whiteboard/permissions')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({
    summary:
      'Get whiteboard write role (exclusive editor), and pending requests (host)',
  })
  async whiteboardPermissions(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_PERMISSIONS, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/whiteboard/write-request')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({
    summary: 'Request exclusive whiteboard write access (viewer → host)',
  })
  async whiteboardWriteRequest(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocWriteRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_WRITE_REQUEST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        participantId: body.participantId,
        displayName: body.displayName,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/whiteboard/grant-write')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({
    summary:
      'Host grants exclusive whiteboard edit (replaces any previous editor)',
  })
  async whiteboardGrantWrite(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocGrantWriteDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_GRANT_WRITE, {
        meetingId,
        orgId: user.orgId,
        hostUserId: user.userId,
        participantId: body.participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/whiteboard/revoke-write')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_WHITEBOARD)
  @ApiOperation({ summary: 'Host revokes whiteboard write access' })
  async whiteboardRevokeWrite(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocGrantWriteDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_REVOKE_WRITE, {
        meetingId,
        orgId: user.orgId,
        hostUserId: user.userId,
        participantId: body.participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Live doc ──────────────────────────────────────────────────────────────

  @Post(':id/live-doc/token')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({ summary: 'Mint collab token for live meeting notes' })
  async liveDocToken(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_TOKEN, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/live-doc/permissions')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({
    summary: 'Get live-doc write role, editors, and pending requests (host)',
  })
  async liveDocPermissions(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_PERMISSIONS, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/live-doc/write-request')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({ summary: 'Request live-doc write access (viewer → host)' })
  async liveDocWriteRequest(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocWriteRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_WRITE_REQUEST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        participantId: body.participantId,
        displayName: body.displayName,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/live-doc/grant-write')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({ summary: 'Host grants live-doc write access to a participant' })
  async liveDocGrantWrite(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocGrantWriteDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_GRANT_WRITE, {
        meetingId,
        orgId: user.orgId,
        hostUserId: user.userId,
        participantId: body.participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/live-doc/revoke-write')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({ summary: 'Host revokes live-doc write access' })
  async liveDocRevokeWrite(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: LiveDocGrantWriteDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_REVOKE_WRITE, {
        meetingId,
        orgId: user.orgId,
        hostUserId: user.userId,
        participantId: body.participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/live-doc/export')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({
    summary: 'Export live doc — download or email (host can email + extra_recipients)',
  })
  async liveDocExport(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ExportMeetingContentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_EXPORT, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        format: body.format ?? 'pdf',
        delivery: body.delivery,
        recipients: body.recipients,
        extraRecipients: body.extraRecipients,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/live-doc')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_LIVEDOC)
  @ApiOperation({ summary: 'Discard live doc (host)' })
  async liveDocDiscard(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_DISCARD, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/moderation')
  @ApiOperation({ summary: 'Get current meeting moderation state' })
  async moderationState(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/moderation/mute-all')
  @ApiOperation({ summary: 'Host mute all participants' })
  async moderationMuteAll(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: MuteAllDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_MUTE_ALL, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        allowParticipantsToUnmute: body.allowParticipantsToUnmute,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/moderation/allow-unmute')
  @ApiOperation({ summary: 'Host allow or lock participant unmute' })
  async moderationAllowUnmute(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: AllowUnmuteDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_ALLOW_UNMUTE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        allowed: body.allowed ?? body.allowParticipantsToUnmute ?? true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/moderation/mute-participant')
  @ApiOperation({ summary: 'Host mute a participant' })
  async moderationMuteParticipant(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ModerateParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_MUTE_PARTICIPANT,
        {
          meetingId,
          orgId: user.orgId,
          userId: user.userId,
          participantId: body.participantId,
          lockUnmute: body.lockUnmute,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/moderation/unmute-participant')
  @ApiOperation({ summary: 'Host request participant unmute' })
  async moderationUnmuteParticipant(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ModerateParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_UNMUTE_PARTICIPANT,
        {
          meetingId,
          orgId: user.orgId,
          userId: user.userId,
          participantId: body.participantId,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/moderation/kick')
  @ApiOperation({ summary: 'Host or co-host remove participant from the meeting' })
  async moderationKick(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ModerateParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_KICK, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        participantId: body.participantId,
        ban: body.ban === true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/bans')
  @ApiOperation({ summary: 'List active meeting bans (host/co-host)' })
  async listBans(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_BANS_LIST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/bans/:banId')
  @ApiOperation({ summary: 'Unban a participant (host/co-host)' })
  async unban(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('banId', ParseUUIDPipe) banId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_UNBAN, {
        meetingId,
        banId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Transcription / minutes ───────────────────────────────────────────────

  @Post(':id/transcription/start')
  @ApiOperation({ summary: 'Start live captions (host/co-host)' })
  async startTranscription(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_START, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/transcription/stop')
  @ApiOperation({ summary: 'Stop live captions (host/co-host)' })
  async stopTranscription(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_STOP, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/transcript')
  @ApiOperation({
    summary: 'Get persisted meeting transcript',
    description:
      'Default policy: host/co-host plus workspace org members. Override with settings.transcriptAccess.',
  })
  async getTranscript(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPT_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/minutes')
  @ApiOperation({ summary: 'Get minutes of meeting' })
  async getMinutes(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/minutes/regenerate')
  @ApiOperation({ summary: 'Regenerate minutes of meeting (host/co-host)' })
  async regenerateMinutes(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_REGENERATE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Breakout rooms ────────────────────────────────────────────────────────

  @Post(':id/breakouts')
  @ApiOperation({ summary: 'Create or replace draft breakout rooms (host/co-host)' })
  async createBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: CreateBreakoutsDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CREATE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/breakouts')
  @ApiOperation({ summary: 'Get breakout state and the caller assignment token' })
  async getBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_GET, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/breakouts/open')
  @ApiOperation({
    summary: 'Open breakouts and mint per-participant sub-room tokens (host/co-host)',
  })
  async openBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_OPEN, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/breakouts/:bid/assign')
  @ApiOperation({ summary: 'Assign a participant to a breakout room (host/co-host)' })
  async assignBreakout(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('bid') _bid: string,
    @Body() body: MoveBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    return this.moveBreakout(user, meetingId, body, req);
  }

  @Post(':id/breakouts/move')
  @ApiOperation({
    summary: 'Move a participant between breakout rooms (deprecated alias)',
    deprecated: true,
  })
  async moveBreakout(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: MoveBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_MOVE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        participantId: body.participantId,
        roomIndex: body.roomIndex,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/breakouts/broadcast')
  @ApiOperation({ summary: 'Broadcast a message to every open breakout room' })
  async broadcastBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: BroadcastBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_BROADCAST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        message: body.message,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/breakouts/close')
  @ApiOperation({ summary: 'Close breakouts without ending the meeting' })
  async closeBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CLOSE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/breakouts/return')
  @ApiOperation({
    summary: 'Rejoin the main room after breakouts close (fresh main-room token)',
  })
  async returnFromBreakouts(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_RETURN, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Polls ─────────────────────────────────────────────────────────────────

  @Post(':id/polls')
  @ApiOperation({ summary: 'Create a poll (host/co-host)' })
  async createPoll(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: CreateMeetingPollDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CREATE, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/polls')
  @ApiOperation({ summary: 'List polls for late joiners' })
  async listPolls(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LIST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/polls/:pollId/launch')
  @ApiOperation({ summary: 'Launch a draft poll (host/co-host)' })
  async launchPoll(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LAUNCH, {
        meetingId,
        pollId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/polls/:pollId/close')
  @ApiOperation({ summary: 'Close a live poll (host/co-host)' })
  async closePoll(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CLOSE, {
        meetingId,
        pollId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/polls/:pollId/vote')
  @ApiOperation({ summary: 'Vote once on a live poll' })
  async votePoll(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Body() body: VoteMeetingPollDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_VOTE, {
        meetingId,
        pollId,
        orgId: user.orgId,
        userId: user.userId,
        optionIds: body.optionIds,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Q&A ───────────────────────────────────────────────────────────────────

  @Post(':id/questions')
  @ApiOperation({ summary: 'Submit a Q&A question' })
  async submitQuestion(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: SubmitMeetingQuestionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_SUBMIT, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/questions')
  @ApiOperation({ summary: 'List Q&A questions for late joiners' })
  async listQuestions(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_LIST, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/questions/:questionId/upvote')
  @ApiOperation({ summary: 'Upvote a question once' })
  async upvoteQuestion(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_UPVOTE, {
        meetingId,
        questionId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/questions/:questionId/answer')
  @ApiOperation({ summary: 'Answer a question (host/co-host)' })
  async answerQuestion(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Body() body: AnswerMeetingQuestionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_ANSWER, {
        meetingId,
        questionId,
        orgId: user.orgId,
        userId: user.userId,
        answer: body.answer,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/questions/:questionId/dismiss')
  @ApiOperation({ summary: 'Dismiss a question (host/co-host)' })
  async dismissQuestion(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_DISMISS, {
        meetingId,
        questionId,
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

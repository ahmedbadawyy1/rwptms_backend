import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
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
  AttachmentPresignDto,
  EngagementEventDto,
  ExportMeetingContentDto,
  RecordingEventDto,
  SendMeetingChatDto,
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
        format: body.format === 'txt' ? 'txt' : 'md',
        delivery: body.delivery,
        recipients: body.recipients,
        extraRecipients: body.extraRecipients,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  // ── Recording audit ───────────────────────────────────────────────────────

  @Post(':id/recording-events')
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'Log recording started/stopped (client-side recording)' })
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
  @RequiresFeature(FeatureKey.COLLAB_MEETINGS, FeatureKey.COLLAB_MEETINGS_RECORDING)
  @ApiOperation({ summary: 'List recording audit events' })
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
        format: body.format,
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
}

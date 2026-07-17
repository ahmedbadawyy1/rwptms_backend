import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { FeatureKey, NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  GuestJoinMeetingDto,
  MeetingLivekitJoinResponseDto,
  MeetingPublicPreviewResponseDto,
} from './dto';
import {
  GuestAttachmentPresignDto,
  GuestChatDto,
  LiveDocWriteRequestDto,
} from './dto/meeting-features.dto';

@ApiTags('Meetings — Public')
@ApiExtraModels(MeetingPublicPreviewResponseDto, MeetingLivekitJoinResponseDto)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({
  type: ApiErrorEnvelopeDto,
  description: 'Invalid or cancelled join token.',
})
@ApiTooManyRequestsResponse({ description: 'Rate limit: 60 requests per minute per IP.' })
@Controller({ path: 'public/meetings', version: '1' })
export class PublicMeetingController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private async assertOrgFeature(joinToken: string, featureKey: string) {
    const check = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHECK_ORG_FEATURE, {
        joinToken,
        featureKey,
      }),
    ).catch(() => ({ allowed: true }));
    if (check && check.allowed === false) {
      throw new ForbiddenException({
        code: 'FEATURE_NOT_AVAILABLE',
        feature: featureKey,
        message: `Host organization plan does not include ${featureKey}`,
      });
    }
  }

  @Get(':joinToken')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({
    summary: 'Preview meeting (no auth)',
    description:
      'Safe metadata for the guest join lobby. Returns `passcodeEnabled` boolean only — ' +
      'never returns the passcode value.',
  })
  @ApiParam({ name: 'joinToken', example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i' })
  @ApiOkResponse({ type: MeetingPublicPreviewResponseDto })
  async preview(
    @Param('joinToken') joinToken: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.PUBLIC_PREVIEW, {
        joinToken,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/join')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Join meeting as guest (no auth)' })
  @ApiParam({ name: 'joinToken', example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i' })
  @ApiOkResponse({ type: MeetingLivekitJoinResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
  async guestJoin(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestJoinMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.GUEST_JOIN, {
        joinToken,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/chat')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest send in-meeting chat' })
  async guestChat(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestChatDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_CHAT);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHAT_SEND, {
        joinToken,
        participantId: body.participantId,
        displayName: body.displayName,
        body: body.body,
        messageType: 'text',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/chat')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest get in-session chat history' })
  async guestChatHistory(
    @Param('joinToken') joinToken: string,
    @Query('limit') limit: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_CHAT);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CHAT_HISTORY, {
        joinToken,
        limit: limit ? Number(limit) : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/attachments/presign')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest attachment upload presign' })
  async guestAttachmentPresign(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestAttachmentPresignDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_PRESIGN, {
        joinToken,
        participantId: body.participantId,
        fileName: body.fileName,
        mimeType: body.mimeType,
        sizeBytes: body.sizeBytes,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/attachments/:attachmentId/complete')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest confirm attachment upload' })
  async guestAttachmentComplete(
    @Param('joinToken') joinToken: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_COMPLETE, {
        joinToken,
        attachmentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/attachments')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest list meeting attachments' })
  async guestAttachmentList(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_LIST, {
        joinToken,
        participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/attachments/:attachmentId')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest download attachment' })
  async guestAttachmentDownload(
    @Param('joinToken') joinToken: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Query('participantId') participantId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_ATTACHMENTS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ATTACHMENT_DOWNLOAD, {
        joinToken,
        attachmentId,
        participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/whiteboard/token')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest whiteboard collab token' })
  async guestWhiteboardToken(
    @Param('joinToken') joinToken: string,
    @Body() body: { participantId?: string },
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_WHITEBOARD);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_CREATE, {
        joinToken,
        participantId: body?.participantId,
        guest: true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/whiteboard/permissions')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest whiteboard permission state' })
  async guestWhiteboardPermissions(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_WHITEBOARD);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_PERMISSIONS, {
        joinToken,
        participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/whiteboard/write-request')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest request exclusive whiteboard write access' })
  async guestWhiteboardWriteRequest(
    @Param('joinToken') joinToken: string,
    @Body() body: LiveDocWriteRequestDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_WHITEBOARD);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WHITEBOARD_WRITE_REQUEST, {
        joinToken,
        participantId: body.participantId,
        displayName: body.displayName,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/live-doc/token')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest live-doc collab token' })
  async guestLiveDocToken(
    @Param('joinToken') joinToken: string,
    @Body() body: { participantId?: string },
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_LIVEDOC);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_TOKEN, {
        joinToken,
        participantId: body?.participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/live-doc/permissions')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest live-doc permission state' })
  async guestLiveDocPermissions(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_LIVEDOC);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_PERMISSIONS, {
        joinToken,
        participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/live-doc/write-request')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest request live-doc write access' })
  async guestLiveDocWriteRequest(
    @Param('joinToken') joinToken: string,
    @Body() body: LiveDocWriteRequestDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_LIVEDOC);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_WRITE_REQUEST, {
        joinToken,
        participantId: body.participantId,
        displayName: body.displayName,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/live-doc/export')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest download live doc (no email fan-out)' })
  async guestLiveDocExport(
    @Param('joinToken') joinToken: string,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_LIVEDOC);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIVE_DOC_EXPORT, {
        joinToken,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

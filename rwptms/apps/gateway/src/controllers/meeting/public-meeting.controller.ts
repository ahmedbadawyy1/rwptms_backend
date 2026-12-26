import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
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
import {
  guestDeviceCookieHeader,
  meetingClientIp,
  meetingJoinThrottle,
  readGuestDeviceToken,
} from './meeting-join-throttle';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { FeatureKey, NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  GuestJoinMeetingDto,
  MeetingLivekitJoinResponseDto,
  MeetingPublicPreviewResponseDto,
  RefreshPublicMeetingTokenDto,
} from './dto';
import {
  GuestAttachmentPresignDto,
  GuestChatDto,
  GuestSendMeetingReactionDto,
  GuestSetMeetingHandDto,
  LiveDocWriteRequestDto,
  MeetingTelemetryDto,
  GuestBreakoutProofDto,
  HostBroadcastBreakoutDto,
  HostCreateBreakoutsDto,
  HostMoveBreakoutDto,
  GuestSubmitMeetingQuestionDto,
  GuestVoteMeetingPollDto,
  HostAnswerMeetingQuestionDto,
  HostCreateMeetingPollDto,
} from './dto/meeting-features.dto';
import {
  CreatePublicInstantMeetingDto,
  CreatePublicScheduledMeetingDto,
  HostClaimDto,
  HostCohostDto,
  HostKickParticipantDto,
  HostMuteAllDto,
  HostMuteParticipantDto,
  HostScreenSharePolicyDto,
  HostSecretDto,
  HostWaitingAuthDto,
} from './dto/meet-hub.dto';

function waitingHostAuth(body: HostWaitingAuthDto) {
  return {
    hostSecret: body.hostSecret,
    participantId: body.participantId,
    sessionSecret: body.sessionSecret,
  };
}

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

  private setGuestDeviceCookie(res: Response, data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const token = (data as { guestDeviceToken?: unknown }).guestDeviceToken;
    if (typeof token !== 'string' || !token) return;
    res.setHeader('Set-Cookie', guestDeviceCookieHeader(token));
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

  @Post('instant')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary: 'Create an instant meeting without login (Taskio Meet)',
    description:
      'Google Meet–style: anyone can start a meeting. Returns LiveKit tokens plus a ' +
      '`hostSecret` (store in the browser; required for host controls). ' +
      'Portal JWT `POST /v1/meetings/instant` is unchanged.',
  })
  @ApiCreatedResponse({ description: 'Meeting created; includes hostSecret once.' })
  async createPublicInstant(
    @Body() body: CreatePublicInstantMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CREATE_PUBLIC_INSTANT, body),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('schedule')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary: 'Schedule a meeting without login (Taskio Meet)',
    description:
      'Creates a future meeting and returns join link, code, and hostSecret. ' +
      'Host joins later via POST …/:joinToken/host (opens 15 minutes before start). ' +
      'Portal JWT POST /v1/meetings is unchanged.',
  })
  @ApiCreatedResponse({ description: 'Scheduled meeting created; includes hostSecret once.' })
  async createPublicScheduled(
    @Body() body: CreatePublicScheduledMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CREATE_PUBLIC_SCHEDULED, body),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/waiting')
  @Throttle({ default: { limit: 180, ttl: 60000 } })
  @ApiOperation({
    summary: 'List waiting guests (hostSecret or host session, no JWT)',
  })
  async hostWaitingList(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostWaitingAuthDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_LIST, {
        meetingId,
        ...waitingHostAuth(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/waiting/admit-all')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Admit all waiting guests (hostSecret or host session)' })
  async hostAdmitAll(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostWaitingAuthDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT_ALL, {
        meetingId,
        ...waitingHostAuth(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/waiting/:ticketId/admit')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Admit waiting guest (hostSecret or host session)' })
  async hostAdmit(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() body: HostWaitingAuthDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT, {
        meetingId,
        ticketId,
        ...waitingHostAuth(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/waiting/:ticketId/deny')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Deny waiting guest (hostSecret or host session)' })
  async hostDeny(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() body: HostWaitingAuthDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_DENY, {
        meetingId,
        ticketId,
        ...waitingHostAuth(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/co-hosts')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Promote a participant to co-host (hostSecret)' })
  async hostPromoteCohost(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostCohostDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_ADD, {
        meetingId,
        participantId: body.participantId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('host/:meetingId/co-hosts/:participantId')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Demote a co-host (hostSecret)' })
  async hostDemoteCohost(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_REMOVE, {
        meetingId,
        participantId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/hands/lower-all')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Lower every raised hand (hostSecret)' })
  async hostLowerAllHands(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_LOWER_ALL, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/lock')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Lock meeting (hostSecret)' })
  async hostLock(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LOCK, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/unlock')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Unlock meeting (hostSecret)' })
  async hostUnlock(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.UNLOCK, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/end')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary: 'End meeting for everyone (hostSecret or active host session)',
  })
  async hostEnd(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostWaitingAuthDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.END, {
        meetingId,
        ...waitingHostAuth(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/screen-share/claim')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Claim screen-share presenter lock (hostSecret)' })
  async hostClaimScreenShare(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_CLAIM, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/screen-share/release')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Release screen-share presenter lock (hostSecret)' })
  async hostReleaseScreenShare(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_RELEASE, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/screen-share/stop')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Stop current screen share (hostSecret)' })
  async hostStopScreenShare(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_STOP, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('host/:meetingId/screen-share/policy')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Update screen-share policy (hostSecret)' })
  async hostPatchScreenSharePolicy(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostScreenSharePolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_POLICY, {
        meetingId,
        hostSecret: body.hostSecret,
        screenSharePolicy: body.screenSharePolicy,
        allowScreenShareTakeover: body.allowScreenShareTakeover,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/moderation/kick')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Kick or ban a participant (hostSecret)' })
  async hostKickParticipant(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostKickParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    if (!body.participantId && !body.identity) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'participantId or identity is required',
      });
    }
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_KICK, {
        meetingId,
        hostSecret: body.hostSecret,
        participantId: body.participantId,
        identity: body.identity,
        ban: body.ban === true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/bans')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'List active meeting bans (hostSecret)' })
  async hostListBans(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_BANS_LIST, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('host/:meetingId/bans/:banId')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Unban a participant (hostSecret)' })
  async hostUnban(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('banId', ParseUUIDPipe) banId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_UNBAN, {
        meetingId,
        banId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/moderation/mute-all')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Mute all participants (hostSecret)' })
  async hostMuteAll(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostMuteAllDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_MUTE_ALL, {
        meetingId,
        hostSecret: body.hostSecret,
        allowParticipantsToUnmute: body.allowParticipantsToUnmute ?? true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/moderation/mute-participant')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Mute one participant (hostSecret)' })
  async hostMuteParticipant(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostMuteParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    if (!body.participantId && !body.identity) {
      throw new ForbiddenException({
        code: 'VALIDATION_ERROR',
        message: 'participantId or identity is required',
      });
    }
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_MUTE_PARTICIPANT,
        {
          meetingId,
          hostSecret: body.hostSecret,
          participantId: body.participantId,
          identity: body.identity,
          lockUnmute: body.lockUnmute ?? true,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/moderation/unmute-participant')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Allow one participant to unmute (hostSecret)' })
  async hostUnmuteParticipant(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostMuteParticipantDto,
    @Req() req: { requestId?: string },
  ) {
    if (!body.participantId && !body.identity) {
      throw new ForbiddenException({
        code: 'VALIDATION_ERROR',
        message: 'participantId or identity is required',
      });
    }
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_UNMUTE_PARTICIPANT,
        {
          meetingId,
          hostSecret: body.hostSecret,
          participantId: body.participantId,
          identity: body.identity,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('by-code/:code')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Preview meeting by short code (no auth)' })
  async previewByCode(
    @Param('code') code: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.PUBLIC_PREVIEW_BY_CODE, {
        code,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('by-code/:code/join')
  @Throttle(meetingJoinThrottle())
  @ApiOperation({ summary: 'Join meeting as guest by short code (no auth)' })
  async guestJoinByCode(
    @Param('code') code: string,
    @Body() body: GuestJoinMeetingDto,
    @Req()
    req: {
      requestId?: string;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: { guestDeviceToken?: string };
    },
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.GUEST_JOIN_BY_CODE, {
        code,
        ...body,
        guestDeviceToken: body.guestDeviceToken ?? readGuestDeviceToken(req),
        callerKey: `ip:${meetingClientIp(req)}`,
      }),
    );
    this.setGuestDeviceCookie(res, data);
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('by-code/:code/waiting/:ticketId')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  @ApiOperation({ summary: 'Poll waiting room status (guest, by code)' })
  async pollWaitingByCode(
    @Param('code') code: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Query('ticketSecret') ticketSecret: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_POLL, {
        ticketId,
        ticketSecret,
        code,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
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

  @Post(':joinToken/telemetry')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Report meeting client telemetry (guest session)' })
  async guestTelemetry(
    @Param('joinToken') joinToken: string,
    @Body() body: MeetingTelemetryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TELEMETRY, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        ttfmMs: body.ttfmMs,
        reconnects: body.reconnects,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/join')
  @Throttle(meetingJoinThrottle())
  @ApiOperation({ summary: 'Join meeting as guest (no auth)' })
  @ApiParam({ name: 'joinToken', example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i' })
  @ApiOkResponse({ type: MeetingLivekitJoinResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
  async guestJoin(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestJoinMeetingDto,
    @Req()
    req: {
      requestId?: string;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: { guestDeviceToken?: string };
    },
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.GUEST_JOIN, {
        joinToken,
        ...body,
        guestDeviceToken: body.guestDeviceToken ?? readGuestDeviceToken(req),
        callerKey: `ip:${meetingClientIp(req)}`,
      }),
    );
    this.setGuestDeviceCookie(res, data);
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/screen-share/claim')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Claim screen-share presenter lock (guest)' })
  async guestClaimScreenShare(
    @Param('joinToken') joinToken: string,
    @Body() body: RefreshPublicMeetingTokenDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_CLAIM, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/screen-share/release')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Release screen-share presenter lock (guest)' })
  async guestReleaseScreenShare(
    @Param('joinToken') joinToken: string,
    @Body() body: RefreshPublicMeetingTokenDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_RELEASE, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/token/refresh')
  @Throttle({ default: { limit: 240, ttl: 60000 } })
  @ApiOperation({
    summary: 'Refresh LiveKit token for a guest or public host',
    description:
      'Guest proof is `participantId` plus `sessionSecret`, or an admitted `ticketId` plus `ticketSecret`. Hosts may send `hostSecret`.',
  })
  @ApiParam({ name: 'joinToken', example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i' })
  @ApiOkResponse({ type: MeetingLivekitJoinResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
  async refreshToken(
    @Param('joinToken') joinToken: string,
    @Body() body: RefreshPublicMeetingTokenDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.PUBLIC_TOKEN_REFRESH, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        ticketId: body.ticketId,
        ticketSecret: body.ticketSecret,
        hostSecret: body.hostSecret,
        guestDeviceToken: body.guestDeviceToken ?? readGuestDeviceToken({
          headers: (req as { headers?: Record<string, string | string[] | undefined> }).headers,
          body,
        }),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/host')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary: 'Re-join as host with hostSecret (no JWT)',
    description: 'Use after refresh when the host still has hostSecret in local storage.',
  })
  async hostClaim(
    @Param('joinToken') joinToken: string,
    @Body() body: HostClaimDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HOST_CLAIM, {
        joinToken,
        hostSecret: body.hostSecret,
        displayName: body.displayName,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/waiting/:ticketId')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  @ApiOperation({ summary: 'Poll waiting room status (guest, by join link)' })
  async pollWaiting(
    @Param('joinToken') joinToken: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Query('ticketSecret') ticketSecret: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_POLL, {
        joinToken,
        ticketId,
        ticketSecret,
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
        replyTo: body.replyTo,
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

  @Post(':joinToken/hands')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest raise or lower hand' })
  async guestSetHand(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestSetMeetingHandDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_REACTIONS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_SET, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        raised: body.raised,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/reactions')
  @Throttle({ default: { limit: 5, ttl: 1000 } })
  @ApiOperation({ summary: 'Guest send an in-meeting reaction' })
  async guestSendReaction(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestSendMeetingReactionDto,
    @Req() req: { requestId?: string },
  ) {
    await this.assertOrgFeature(joinToken, FeatureKey.COLLAB_MEETINGS_REACTIONS);
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.REACTION_SEND, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        emoji: body.emoji,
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

  @Post('host/:meetingId/transcription/start')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Start live captions (hostSecret)' })
  async hostStartTranscription(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_START, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/transcription/stop')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Stop live captions (hostSecret)' })
  async hostStopTranscription(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_STOP, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/transcript')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Get persisted meeting transcript (hostSecret)' })
  async hostGetTranscript(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPT_GET, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/minutes')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Get minutes of meeting (hostSecret)' })
  async hostGetMinutes(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_GET, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/minutes/regenerate')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Regenerate minutes of meeting (hostSecret)' })
  async hostRegenerateMinutes(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_REGENERATE, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/transcript')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary: 'Get persisted meeting transcript (guest session)',
    description:
      'Requires participantId + sessionSecret. Allowed when settings.transcriptAccess is `participants`.',
  })
  async guestGetTranscript(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string,
    @Query('sessionSecret') sessionSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPT_GET, {
        joinToken,
        participantId,
        sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/minutes')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Get minutes of meeting (guest session)' })
  async guestGetMinutes(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string,
    @Query('sessionSecret') sessionSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_GET, {
        joinToken,
        participantId,
        sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/breakouts')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Create breakout rooms (hostSecret)' })
  async hostCreateBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostCreateBreakoutsDto,
    @Req() req: { requestId?: string },
  ) {
    const { hostSecret, ...rest } = body;
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CREATE, {
        meetingId,
        hostSecret,
        ...rest,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/breakouts')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Get breakout state (hostSecret)' })
  async hostGetBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_GET, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/breakouts/open')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Open breakouts (hostSecret)' })
  async hostOpenBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_OPEN, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('host/:meetingId/breakouts/:bid/assign')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Assign a participant to a breakout (hostSecret)' })
  async hostAssignBreakout(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('bid') _bid: string,
    @Body() body: HostMoveBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    return this.hostMoveBreakout(meetingId, body, req);
  }

  @Post('host/:meetingId/breakouts/move')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary: 'Move a participant between breakouts (deprecated alias)',
    deprecated: true,
  })
  async hostMoveBreakout(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostMoveBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_MOVE, {
        meetingId,
        hostSecret: body.hostSecret,
        participantId: body.participantId,
        roomIndex: body.roomIndex,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/breakouts/broadcast')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Broadcast to all breakout rooms (hostSecret)' })
  async hostBroadcastBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostBroadcastBreakoutDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_BROADCAST, {
        meetingId,
        hostSecret: body.hostSecret,
        message: body.message,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/breakouts/close')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Close breakouts without ending the meeting' })
  async hostCloseBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CLOSE, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/breakouts/return')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Host return to the main room after breakouts close' })
  async hostReturnFromBreakouts(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_RETURN, {
        meetingId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/breakouts')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Get breakout assignment for a guest session' })
  async guestGetBreakouts(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string,
    @Query('sessionSecret') sessionSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_GET, {
        joinToken,
        participantId,
        sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/breakouts/return')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest return to the main room after breakouts close' })
  async guestReturnFromBreakouts(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestBreakoutProofDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_RETURN, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/polls')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Create a poll (hostSecret)' })
  async hostCreatePoll(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Body() body: HostCreateMeetingPollDto,
    @Req() req: { requestId?: string },
  ) {
    const { hostSecret, ...rest } = body;
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CREATE, {
        meetingId,
        hostSecret,
        ...rest,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/polls')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'List polls (hostSecret)' })
  async hostListPolls(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LIST, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/polls/:pollId/launch')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Launch a poll (hostSecret)' })
  async hostLaunchPoll(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LAUNCH, {
        meetingId,
        pollId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/polls/:pollId/close')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Close a poll (hostSecret)' })
  async hostClosePoll(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CLOSE, {
        meetingId,
        pollId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/polls')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'List polls (guest session)' })
  async guestListPolls(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string,
    @Query('sessionSecret') sessionSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LIST, {
        joinToken,
        participantId,
        sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/polls/:pollId/vote')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest vote once on a live poll' })
  async guestVotePoll(
    @Param('joinToken') joinToken: string,
    @Param('pollId', ParseUUIDPipe) pollId: string,
    @Body() body: GuestVoteMeetingPollDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_VOTE, {
        joinToken,
        pollId,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        optionIds: body.optionIds,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/questions')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest submit a Q&A question' })
  async guestSubmitQuestion(
    @Param('joinToken') joinToken: string,
    @Body() body: GuestSubmitMeetingQuestionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_SUBMIT, {
        joinToken,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
        body: body.body,
        anonymous: body.anonymous,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':joinToken/questions')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'List Q&A questions (guest session)' })
  async guestListQuestions(
    @Param('joinToken') joinToken: string,
    @Query('participantId') participantId: string,
    @Query('sessionSecret') sessionSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_LIST, {
        joinToken,
        participantId,
        sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':joinToken/questions/:questionId/upvote')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Guest upvote a question once' })
  async guestUpvoteQuestion(
    @Param('joinToken') joinToken: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Body() body: GuestBreakoutProofDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_UPVOTE, {
        joinToken,
        questionId,
        participantId: body.participantId,
        sessionSecret: body.sessionSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('host/:meetingId/questions')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'List Q&A questions (hostSecret)' })
  async hostListQuestions(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Query('hostSecret') hostSecret: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_LIST, {
        meetingId,
        hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/questions/:questionId/answer')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Answer a question (hostSecret)' })
  async hostAnswerQuestion(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Body() body: HostAnswerMeetingQuestionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_ANSWER, {
        meetingId,
        questionId,
        hostSecret: body.hostSecret,
        answer: body.answer,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('host/:meetingId/questions/:questionId/dismiss')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Dismiss a question (hostSecret)' })
  async hostDismissQuestion(
    @Param('meetingId', ParseUUIDPipe) meetingId: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Body() body: HostSecretDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_DISMISS, {
        meetingId,
        questionId,
        hostSecret: body.hostSecret,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

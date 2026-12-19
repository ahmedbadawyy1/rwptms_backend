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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientProxy } from '@nestjs/microservices';
import { meetingJoinThrottle } from './meeting-join-throttle';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, CurrentUser, type IAuthUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  AddMeetingParticipantsDto,
  CancelMeetingQueryDto,
  CreateMeetingDto,
  JoinMeetingDto,
  RefreshMeetingTokenDto,
  ScreenShareClaimDto,
  ScreenSharePolicyDto,
  ListMeetingsQueryDto,
  MeetingLinksPatchDto,
  SessionPingDto,
  UpdateMeetingDto,
  PromoteCohostDto,
  MeetingResponseDto,
  MeetingListResponseDto,
  MeetingJoinResponseDto,
  MeetingPasscodeResponseDto,
  MeetingSuccessResponseDto,
  CreateInstantMeetingDto,
  JoinByCodeDto,
} from './dto';
import { MeetingTelemetryDto } from './dto/meeting-features.dto';

@ApiTags('Meetings')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  MeetingResponseDto,
  MeetingListResponseDto,
  MeetingJoinResponseDto,
  MeetingPasscodeResponseDto,
  MeetingSuccessResponseDto,
)
@ApiBadRequestResponse({
  type: ApiErrorEnvelopeDto,
  description: 'Validation error or invalid schedule (e.g. endsAt before startsAt).',
})
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'meetings', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.COLLAB_MEETINGS)
export class MeetingController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('instant')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Start an instant meeting (live now)' })
  @ApiCreatedResponse({ type: MeetingResponseDto })
  async createInstant(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreateInstantMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CREATE_INSTANT, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('resolve-code')
  @ApiOperation({ summary: 'Resolve a meeting join code (authenticated preview)' })
  async resolveCode(
    @CurrentUser() user: IAuthUser,
    @Query('code') code: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.RESOLVE_CODE, {
        userId: user.userId,
        orgId: user.orgId,
        code,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('join-by-code')
  @Throttle(meetingJoinThrottle())
  @ApiOperation({ summary: 'Join a meeting using a short meeting code' })
  @ApiOkResponse({ type: MeetingJoinResponseDto })
  async joinByCode(
    @CurrentUser() user: IAuthUser,
    @Body() body: JoinByCodeDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.JOIN_BY_CODE, {
        userId: user.userId,
        orgId: user.orgId,
        code: body.code,
        passcode: body.passcode,
        mode: body.mode,
        callerKey: `user:${user.userId}`,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a scheduled meeting',
    description:
      'Creates a meeting with a shareable join link and optional passcode. ' +
      'Optional `recurrence` creates a series with one fixed join link for every occurrence. ' +
      'Returns `passcode` once when `passcodeEnabled` is true. ' +
      'Invite org members and external guests immediately or later via POST …/participants. ' +
      'Invitation emails include a `.ics` calendar attachment (with RRULE when recurring).',
  })
  @ApiCreatedResponse({
    type: MeetingResponseDto,
    description:
      'Meeting created. Response includes `joinUrl`, `joinToken`, and plaintext `passcode` (when enabled).',
  })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreateMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get()
  @ApiOperation({
    summary: 'List meetings for the current user',
    description:
      'Returns meetings where the caller is host or an invited participant. ' +
      'Use `filter=upcoming` for active/future meetings or `filter=past` for history.',
  })
  @ApiOkResponse({ type: MeetingListResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query() query: ListMeetingsQueryDto,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        filter: query.filter,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get meeting details',
    description:
      'Full meeting record including participants and public `livekitWsUrl` for lobby signaling warmup. `passcode` is null unless returned at create/regenerate. LiveKit API keys are never returned.',
  })
  @ApiParam({
    name: 'id',
    format: 'uuid',
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
  })
  @ApiOkResponse({ type: MeetingResponseDto })
  async get(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.GET, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a meeting',
    description:
      'Host only. Rescheduling resets the 15-minute reminder sent flag. ' +
      'Toggling `passcodeEnabled` on returns a new `passcode` once. ' +
      'For recurring meetings, pass `scope: "series"` (default) or `scope: "this"`. ' +
      'Invitees receive update emails when schedule or details change.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: UpdateMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        patch: body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/links')
  @ApiOperation({
    summary: 'Patch meeting links and recording metadata',
    description:
      'Updates linked tasks and optional recording metadata for a meeting. ' +
      'Allowed for the host or invited participants.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async patchLinks(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: MeetingLinksPatchDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.UPDATE_LINKS, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        patch: body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Cancel a meeting',
    description:
      'Host only. Sets status to `cancelled`, ends the LiveKit room, and emails all invitees. ' +
      'For recurring meetings, use `?scope=this` (default) or `?scope=series`.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingSuccessResponseDto })
  async cancel(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Query() query: CancelMeetingQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.CANCEL, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        scope: query.scope,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/participants')
  @ApiOperation({
    summary: 'Invite participants',
    description:
      'Host only. Add org members (`userIds`) and/or external guests (`emails`). ' +
      'Works while status is `scheduled` or `live`. Each new invitee receives an email with join link and calendar file. ' +
      'During a live meeting, email copy uses urgent “join now” wording.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({
    type: MeetingResponseDto,
    description: 'Updated meeting including the full participant list.',
  })
  async addParticipants(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: AddMeetingParticipantsDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.ADD_PARTICIPANTS, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        userIds: body.userIds,
        emails: body.emails,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/participants/:participantId')
  @ApiOperation({
    summary: 'Remove an invited participant',
    description: 'Host only. Cannot remove the host row.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'participantId', format: 'uuid' })
  @ApiOkResponse({ type: MeetingSuccessResponseDto })
  async removeParticipant(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.REMOVE_PARTICIPANT, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        participantId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/regenerate-passcode')
  @ApiOperation({
    summary: 'Regenerate meeting passcode',
    description:
      'Host only. Issues a new numeric passcode and enables passcode protection. ' +
      'Plaintext `passcode` is returned once in the response.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingPasscodeResponseDto })
  async regeneratePasscode(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.REGENERATE_PASSCODE, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/join')
  @Throttle(meetingJoinThrottle())
  @ApiOperation({
    summary: 'Join meeting (authenticated)',
    description:
      'Returns LiveKit credentials for the logged-in org member. ' +
      'Pass `passcode` when `passcodeEnabled` is true. ' +
      'Multi-device: use `mode=switch` (move call here) or `mode=additional` (join muted on a second device). ' +
      '`mode=auto` (default) returns 409 `ALREADY_IN_MEETING` if another device is already connected — call GET …/sessions/me first. ' +
      'First join transitions meeting status from `scheduled` to `live`. ' +
      'Connect with `@livekit/components-react` using `livekitToken` and `livekitWsUrl`.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingJoinResponseDto })
  @ApiEntitlementForbiddenResponse()
  @ApiConflictResponse({
    type: ApiErrorEnvelopeDto,
    description:
      'Meeting ended/cancelled, room full (`ROOM_FULL`), or already connected (`ALREADY_IN_MEETING`).',
  })
  async join(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: JoinMeetingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.JOIN, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        passcode: body.passcode,
        mode: body.mode,
        device: body.device,
        callerKey: `user:${user.userId}`,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/token/refresh')
  @ApiOperation({
    summary: 'Refresh LiveKit token (authenticated)',
    description:
      'Re-issues a LiveKit token from current host/co-host role, share policy, and ban list. Requires the join `sessionId`.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingJoinResponseDto })
  async refreshToken(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: RefreshMeetingTokenDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TOKEN_REFRESH, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/sessions/me')
  @ApiOperation({
    summary: 'List my device sessions in this meeting',
    description:
      'Call from the lobby before join. When `alreadyInMeeting` is true, show Switch / Join as another device UI.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: '{ alreadyInMeeting, participantId, devices[] }' })
  async sessionsMe(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SESSIONS_ME, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/sessions/:sessionId/leave')
  @ApiOperation({
    summary: 'Leave this device session only',
    description:
      'Disconnects one device. If it was the last device, the person leaves the meeting.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: MeetingSuccessResponseDto })
  async leaveSession(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SESSION_LEAVE, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/sessions/:sessionId/ping')
  @ApiOperation({
    summary: 'Heartbeat for a device session',
    description:
      'Call every ~30s while connected so the session is not pruned as stale (2 min).',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  async pingSession(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() body: SessionPingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SESSION_PING, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        sessionId,
        micEnabled: body.micEnabled,
        cameraEnabled: body.cameraEnabled,
        speakerEnabled: body.speakerEnabled,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/telemetry')
  @ApiOperation({
    summary: 'Report meeting client telemetry',
    description: 'Accepts ttfmMs and reconnects for RTC metrics.',
  })
  async telemetry(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: MeetingTelemetryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TELEMETRY, {
        meetingId,
        orgId: user.orgId,
        userId: user.userId,
        ttfmMs: body.ttfmMs,
        reconnects: body.reconnects,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/leave')
  @ApiOperation({
    summary: 'Leave meeting',
    description:
      'Leaves on **all** devices for this user. To leave one device only, use POST …/sessions/:sessionId/leave.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingSuccessResponseDto })
  async leave(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LEAVE, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/end')
  @ApiOperation({
    summary: 'End meeting for everyone',
    description:
      'Host only. Sets status to `ended`, deletes the LiveKit room, and disconnects all participants.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: MeetingSuccessResponseDto })
  async end(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.END, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/waiting')
  @ApiOperation({ summary: 'List guests waiting for host admit (host only)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  async listWaiting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_LIST, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/waiting/admit-all')
  @ApiOperation({ summary: 'Admit all waiting guests (host only)' })
  async admitAllWaiting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT_ALL, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/waiting/:ticketId/admit')
  @ApiOperation({ summary: 'Admit a waiting guest (host only)' })
  async admitWaiting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        ticketId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/waiting/:ticketId/deny')
  @ApiOperation({ summary: 'Deny a waiting guest (host only)' })
  async denyWaiting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_DENY, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        ticketId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/lock')
  @ApiOperation({ summary: 'Lock meeting — block new joiners (host only)' })
  async lockMeeting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LOCK, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/unlock')
  @ApiOperation({ summary: 'Unlock meeting (host only)' })
  async unlockMeeting(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.UNLOCK, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/screen-share/claim')
  @ApiOperation({ summary: 'Claim the single screen-share presenter lock' })
  async claimScreenShare(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ScreenShareClaimDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_CLAIM, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/screen-share/release')
  @ApiOperation({ summary: 'Release the screen-share presenter lock' })
  async releaseScreenShare(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ScreenShareClaimDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_RELEASE, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/screen-share/stop')
  @ApiOperation({ summary: 'Stop the current screen share (host/co-host)' })
  async stopScreenShare(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_STOP, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/screen-share/policy')
  @ApiOperation({ summary: 'Update screen-share policy (host/co-host)' })
  async patchScreenSharePolicy(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: ScreenSharePolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        meetingId,
        screenSharePolicy: body.screenSharePolicy,
        allowScreenShareTakeover: body.allowScreenShareTakeover,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/co-hosts')
  @ApiOperation({ summary: 'Promote a participant to co-host (host only)' })
  async promoteCohost(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: PromoteCohostDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_ADD, {
        meetingId,
        participantId: body.participantId,
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/co-hosts/:participantId')
  @ApiOperation({ summary: 'Demote a co-host (host only)' })
  async demoteCohost(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_REMOVE, {
        meetingId,
        participantId,
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

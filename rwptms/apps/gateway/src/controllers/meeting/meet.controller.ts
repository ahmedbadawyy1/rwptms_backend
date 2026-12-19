import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { ClientProxy } from '@nestjs/microservices';
import {
  meetingClientIp,
  meetingJoinThrottle,
} from './meeting-join-throttle';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { MeetJwtAuthGuard } from '../../auth/meet-jwt-auth.guard';
import type { IMeetAuthUser } from '../../auth/meet-jwt.strategy';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CreatePublicInstantMeetingDto,
  CreatePublicScheduledMeetingDto,
  MeetKickParticipantDto,
  MeetPromoteCohostDto,
} from './dto/meet-hub.dto';
import {
  GuestJoinMeetingDto,
  RefreshMeetTokenDto,
  ScreenShareClaimDto,
  ScreenSharePolicyDto,
} from './dto';
import {
  MeetingTelemetryDto,
  SendMeetingReactionDto,
  SetMeetingHandDto,
  BroadcastBreakoutDto,
  CreateBreakoutsDto,
  MoveBreakoutDto,
  AnswerMeetingQuestionDto,
  CreateMeetingPollDto,
  SubmitMeetingQuestionDto,
  VoteMeetingPollDto,
} from './dto/meeting-features.dto';

class MeetJoinBodyDto extends GuestJoinMeetingDto {
  /** Join with Google/Microsoft without creating a Taskio account. */
  @IsOptional()
  @IsBoolean()
  joinOnly?: boolean;

  @IsOptional()
  @IsIn(['GOOGLE', 'MICROSOFT'])
  provider?: 'GOOGLE' | 'MICROSOFT';

  @IsOptional()
  @IsString()
  idToken?: string;
}

@ApiTags('Taskio Meet')
@Controller({ path: 'meet', version: '1' })
export class MeetController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('mine')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'List meetings for the signed-in Taskio identity' })
  async listMine(
    @Req() req: { user: IMeetAuthUser; requestId?: string },
    @Query('filter') filter?: 'upcoming' | 'past',
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_LIST_MINE, {
        taskioIdentityId: req.user.taskioIdentityId,
        filter,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('instant')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Start instant meeting (Meet session required)' })
  async createInstant(
    @Body() body: CreatePublicInstantMeetingDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_CREATE_INSTANT, {
        taskioIdentityId: req.user.taskioIdentityId,
        title: body.title,
        passcodeEnabled: body.passcodeEnabled,
        waitingRoomEnabled: body.waitingRoomEnabled,
        muteOnEntry: body.muteOnEntry,
        joinBeforeHost: body.joinBeforeHost,
        maxParticipants: body.maxParticipants,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('schedule')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Schedule a meeting (Meet session required)' })
  async schedule(
    @Body() body: CreatePublicScheduledMeetingDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_CREATE_SCHEDULED, {
        taskioIdentityId: req.user.taskioIdentityId,
        title: body.title,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        timezone: body.timezone,
        passcodeEnabled: body.passcodeEnabled,
        waitingRoomEnabled: body.waitingRoomEnabled,
        muteOnEntry: body.muteOnEntry,
        joinBeforeHost: body.joinBeforeHost,
        maxParticipants: body.maxParticipants,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('join/:joinToken')
  @HttpCode(HttpStatus.OK)
  @Throttle(meetingJoinThrottle())
  @ApiOperation({
    summary: 'Join by link — Taskio session, OIDC join-only, or guest',
  })
  async join(
    @Param('joinToken') joinToken: string,
    @Body() body: MeetJoinBodyDto,
    @Req()
    req: {
      user?: IMeetAuthUser;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      requestId?: string;
    },
  ) {
    let identityContext: Record<string, unknown> | undefined;

    const rawAuth = req.headers?.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] ?? '' : rawAuth ?? '';
    const bearer = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (bearer) {
      try {
        const decoded = await firstValueFrom(
          this.authClient.send(NATS_PATTERNS.AUTH.MEET_VALIDATE_TOKEN, {
            accessToken: bearer,
          }),
        );
        if (decoded?.taskioIdentityId) {
          const identity = await firstValueFrom(
            this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_GET_IDENTITY, {
              taskioIdentityId: decoded.taskioIdentityId,
            }),
          );
          identityContext = {
            kind: 'taskio_user',
            identity: {
              id: identity.id,
              provider: identity.provider,
              email: identity.email,
              displayName: identity.displayName,
              avatarUrl: identity.avatarUrl,
              workspaceUserId: identity.workspaceUserId,
            },
          };
        }
      } catch {
        /* fall through */
      }
    }

    if (!identityContext) {
      if (body.idToken && body.provider) {
        const verified = await firstValueFrom(
          this.authClient.send(NATS_PATTERNS.AUTH.MEET_VERIFY_OIDC, {
            provider: body.provider,
            idToken: body.idToken,
          }),
        );
        if (body.joinOnly === true) {
          identityContext = {
            kind: 'external',
            provider: verified.provider,
            providerSubject: verified.providerSubject,
            email: verified.email,
            displayName: verified.displayName || 'Participant',
            avatarUrl: verified.avatarUrl,
          };
        } else {
          const identity = await firstValueFrom(
            this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_UPSERT_OIDC_IDENTITY, {
              provider: verified.provider,
              providerSubject: verified.providerSubject,
              email: verified.email,
              displayName: verified.displayName,
              avatarUrl: verified.avatarUrl,
            }),
          );
          identityContext = {
            kind: 'taskio_user',
            identity: {
              id: identity.id,
              provider: identity.provider,
              email: identity.email,
              displayName: identity.displayName,
              avatarUrl: identity.avatarUrl,
              workspaceUserId: identity.workspaceUserId,
            },
          };
        }
      } else {
        identityContext = {
          kind: 'guest',
          displayName: body.displayName?.trim() || 'Guest',
          email: body.email,
        };
      }
    }

    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_JOIN, {
        joinToken,
        identityContext,
        passcode: body.passcode,
        displayName: body.displayName,
        email: body.email,
        callerKey:
          identityContext &&
          typeof identityContext === 'object' &&
          identityContext.kind === 'taskio_user' &&
          identityContext.identity &&
          typeof identityContext.identity === 'object' &&
          'id' in identityContext.identity
            ? `identity:${String((identityContext.identity as { id: string }).id)}`
            : `ip:${meetingClientIp(req)}`,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/token/refresh')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({
    summary: 'Refresh LiveKit token (Meet JWT)',
    description:
      'Re-issues a LiveKit token from the signed-in Taskio identity’s current role and grants.',
  })
  async refreshToken(
    @Param('meetingId') meetingId: string,
    @Body() body: RefreshMeetTokenDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_TOKEN_REFRESH, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/waiting')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Waiting room list (Meet host session)' })
  async waitingList(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_LIST, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/waiting/admit-all')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Admit all waiting guests (Meet host session)' })
  async admitAll(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT_ALL, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/waiting/:ticketId/admit')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Admit one waiting guest (Meet host session)' })
  async admitOne(
    @Param('meetingId') meetingId: string,
    @Param('ticketId') ticketId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_ADMIT, {
        meetingId,
        ticketId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/waiting/:ticketId/deny')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Deny one waiting guest (Meet host session)' })
  async denyOne(
    @Param('meetingId') meetingId: string,
    @Param('ticketId') ticketId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.WAITING_DENY, {
        meetingId,
        ticketId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/moderation/mute-all')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Mute all participants (Meet host session)' })
  async muteAll(
    @Param('meetingId') meetingId: string,
    @Body() body: { allowParticipantsToUnmute?: boolean },
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_MUTE_ALL, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        allowParticipantsToUnmute: body?.allowParticipantsToUnmute ?? true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/moderation/mute-participant')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Mute one participant (Meet host session)' })
  async muteParticipant(
    @Param('meetingId') meetingId: string,
    @Body()
    body: {
      participantId?: string;
      identity?: string;
      lockUnmute?: boolean;
    },
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_MUTE_PARTICIPANT,
        {
          meetingId,
          taskioIdentityId: req.user.taskioIdentityId,
          participantId: body.participantId,
          identity: body.identity,
          lockUnmute: body.lockUnmute ?? true,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/moderation/unmute-participant')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Allow one participant to unmute (Meet host session)' })
  async unmuteParticipant(
    @Param('meetingId') meetingId: string,
    @Body() body: { participantId?: string; identity?: string },
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(
        NATS_PATTERNS.MEETING.MODERATION_UNMUTE_PARTICIPANT,
        {
          meetingId,
          taskioIdentityId: req.user.taskioIdentityId,
          participantId: body.participantId,
          identity: body.identity,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/moderation/kick')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Kick or ban a participant (Meet host/co-host)' })
  async kickParticipant(
    @Param('meetingId') meetingId: string,
    @Body() body: MeetKickParticipantDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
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
        taskioIdentityId: req.user.taskioIdentityId,
        participantId: body.participantId,
        identity: body.identity,
        ban: body.ban === true,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/bans')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'List active meeting bans (Meet host/co-host)' })
  async listBans(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_BANS_LIST, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/lock')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Lock meeting — block new joiners (Meet host/co-host)' })
  async lockMeeting(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.LOCK, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/unlock')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Unlock meeting (Meet host/co-host)' })
  async unlockMeeting(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.UNLOCK, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/end')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({
    summary: 'End meeting for everyone (Meet host only)',
    description:
      'Sets status to `ended`, broadcasts `meeting.ended`, deletes the LiveKit room, and disconnects all participants.',
  })
  async endMeeting(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.END, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('meetings/:meetingId/bans/:banId')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Unban a participant (Meet host/co-host)' })
  async unban(
    @Param('meetingId') meetingId: string,
    @Param('banId') banId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MODERATION_UNBAN, {
        meetingId,
        banId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/screen-share/claim')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Claim screen-share presenter lock (Meet JWT)' })
  async claimScreenShare(
    @Param('meetingId') meetingId: string,
    @Body() body: ScreenShareClaimDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_CLAIM, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/screen-share/release')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Release screen-share presenter lock (Meet JWT)' })
  async releaseScreenShare(
    @Param('meetingId') meetingId: string,
    @Body() body: ScreenShareClaimDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_RELEASE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        sessionId: body.sessionId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/screen-share/stop')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Stop current screen share (Meet host/co-host)' })
  async stopScreenShare(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_STOP, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('meetings/:meetingId/screen-share/policy')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Update screen-share policy (Meet host/co-host)' })
  async patchScreenSharePolicy(
    @Param('meetingId') meetingId: string,
    @Body() body: ScreenSharePolicyDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.SCREEN_SHARE_POLICY, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        screenSharePolicy: body.screenSharePolicy,
        allowScreenShareTakeover: body.allowScreenShareTakeover,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/co-hosts')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Promote a participant to co-host (Meet host only)' })
  async promoteCohost(
    @Param('meetingId') meetingId: string,
    @Body() body: MeetPromoteCohostDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_ADD, {
        meetingId,
        participantId: body.participantId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('meetings/:meetingId/co-hosts/:participantId')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Demote a co-host (Meet host only)' })
  async demoteCohost(
    @Param('meetingId') meetingId: string,
    @Param('participantId') participantId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.COHOST_REMOVE, {
        meetingId,
        participantId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/hands')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Raise or lower your hand (Meet JWT)' })
  async setHand(
    @Param('meetingId') meetingId: string,
    @Body() body: SetMeetingHandDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_SET, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        raised: body.raised,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/hands/lower-all')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Lower every raised hand (Meet host/co-host)' })
  async lowerAllHands(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.HANDS_LOWER_ALL, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/reactions')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Send an in-meeting reaction (Meet JWT)' })
  async sendReaction(
    @Param('meetingId') meetingId: string,
    @Body() body: SendMeetingReactionDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.REACTION_SEND, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        emoji: body.emoji,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/telemetry')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Report meeting client telemetry (Meet JWT)' })
  async telemetry(
    @Param('meetingId') meetingId: string,
    @Body() body: MeetingTelemetryDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TELEMETRY, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        ttfmMs: body.ttfmMs,
        reconnects: body.reconnects,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/transcription/start')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Start live captions (Meet host/co-host)' })
  async startTranscription(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_START, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/transcription/stop')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Stop live captions (Meet host/co-host)' })
  async stopTranscription(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPTION_STOP, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/transcript')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Get persisted meeting transcript (Meet JWT)' })
  async getTranscript(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPT_GET, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/minutes')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Get minutes of meeting (Meet JWT)' })
  async getMinutes(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_GET, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/minutes/regenerate')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Regenerate minutes of meeting (Meet host/co-host)' })
  async regenerateMinutes(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MINUTES_REGENERATE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/breakouts')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Create breakout rooms (Meet host/co-host)' })
  async createBreakouts(
    @Param('meetingId') meetingId: string,
    @Body() body: CreateBreakoutsDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CREATE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/breakouts')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Get breakout state (Meet JWT)' })
  async getBreakouts(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_GET, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/breakouts/open')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Open breakouts (Meet host/co-host)' })
  async openBreakouts(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_OPEN, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('meetings/:meetingId/breakouts/:bid/assign')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Assign a participant to a breakout (Meet host/co-host)' })
  async assignBreakout(
    @Param('meetingId') meetingId: string,
    @Param('bid') _bid: string,
    @Body() body: MoveBreakoutDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    return this.moveBreakout(meetingId, body, req);
  }

  @Post('meetings/:meetingId/breakouts/move')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({
    summary: 'Move a participant between breakouts (deprecated alias)',
    deprecated: true,
  })
  async moveBreakout(
    @Param('meetingId') meetingId: string,
    @Body() body: MoveBreakoutDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_MOVE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        participantId: body.participantId,
        roomIndex: body.roomIndex,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/breakouts/broadcast')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Broadcast to all breakout rooms (Meet host/co-host)' })
  async broadcastBreakouts(
    @Param('meetingId') meetingId: string,
    @Body() body: BroadcastBreakoutDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_BROADCAST, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        message: body.message,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/breakouts/close')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Close breakouts without ending the meeting' })
  async closeBreakouts(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_CLOSE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/breakouts/return')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Return to the main room after breakouts close' })
  async returnFromBreakouts(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.BREAKOUT_RETURN, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/polls')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Create a poll (Meet host/co-host)' })
  async createPoll(
    @Param('meetingId') meetingId: string,
    @Body() body: CreateMeetingPollDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CREATE, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/polls')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'List polls (Meet JWT)' })
  async listPolls(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LIST, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/polls/:pollId/launch')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Launch a poll (Meet host/co-host)' })
  async launchPoll(
    @Param('meetingId') meetingId: string,
    @Param('pollId') pollId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_LAUNCH, {
        meetingId,
        pollId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/polls/:pollId/close')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Close a poll (Meet host/co-host)' })
  async closePoll(
    @Param('meetingId') meetingId: string,
    @Param('pollId') pollId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_CLOSE, {
        meetingId,
        pollId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/polls/:pollId/vote')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Vote once on a live poll (Meet JWT)' })
  async votePoll(
    @Param('meetingId') meetingId: string,
    @Param('pollId') pollId: string,
    @Body() body: VoteMeetingPollDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.POLL_VOTE, {
        meetingId,
        pollId,
        taskioIdentityId: req.user.taskioIdentityId,
        optionIds: body.optionIds,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/questions')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Submit a Q&A question (Meet JWT)' })
  async submitQuestion(
    @Param('meetingId') meetingId: string,
    @Body() body: SubmitMeetingQuestionDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_SUBMIT, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('meetings/:meetingId/questions')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'List Q&A questions (Meet JWT)' })
  async listQuestions(
    @Param('meetingId') meetingId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_LIST, {
        meetingId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/questions/:questionId/upvote')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Upvote a question once (Meet JWT)' })
  async upvoteQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_UPVOTE, {
        meetingId,
        questionId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/questions/:questionId/answer')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Answer a question (Meet host/co-host)' })
  async answerQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Body() body: AnswerMeetingQuestionDto,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_ANSWER, {
        meetingId,
        questionId,
        taskioIdentityId: req.user.taskioIdentityId,
        answer: body.answer,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('meetings/:meetingId/questions/:questionId/dismiss')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Dismiss a question (Meet host/co-host)' })
  async dismissQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Req() req: { user: IMeetAuthUser; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.QUESTION_DISMISS, {
        meetingId,
        questionId,
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { MeetJwtAuthGuard } from '../../auth/meet-jwt-auth.guard';
import type { IMeetAuthUser } from '../../auth/meet-jwt.strategy';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CreatePublicInstantMeetingDto,
  CreatePublicScheduledMeetingDto,
} from './dto/meet-hub.dto';
import { GuestJoinMeetingDto } from './dto';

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
        maxParticipants: body.maxParticipants,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('join/:joinToken')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Join by link — Taskio session, OIDC join-only, or guest',
  })
  async join(
    @Param('joinToken') joinToken: string,
    @Body() body: MeetJoinBodyDto,
    @Req()
    req: { user?: IMeetAuthUser; headers?: Record<string, string | undefined>; requestId?: string },
  ) {
    let identityContext: Record<string, unknown> | undefined;

    const authHeader = req.headers?.authorization ?? '';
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
}

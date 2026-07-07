import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CommCollectionResponseDto,
  CommSuccessResponseDto,
} from './dto/responses.dto';
import { SubmitVoiceDiagnosticDto } from './dto/voice-diagnostic.dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Communication — Voice')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.COLLAB_VOICE)
export class VoiceController {
  constructor(
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('channels/:id/voice')
  @ApiOperation({ summary: 'Create a voice room in a channel' })
  @ApiResponse({
    status: 201,
    description: 'Returns roomId and livekitToken',
    type: CommSuccessResponseDto,
  })
  async createRoom(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { name?: string } | undefined,
    @Req() req: { requestId?: string },
  ) {
    const name = (body?.name ?? '').trim() || 'Voice room';
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_CREATE_ROOM, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        name,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/leave-all')
  @ApiOperation({
    summary:
      'Leave all active voice sessions (Discord-style: call when switching text channel away from voice)',
  })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async leaveAll(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_LEAVE_ALL, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('voice/activity')
  @ApiOperation({
    summary:
      'Voice presence for sidebar (Discord-style): per channel, users currently in voice. Resolve avatars via your users API using userId.',
  })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async voiceActivity(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_ACTIVITY_ORG, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/:roomId/join')
  @ApiOperation({ summary: 'Get a Livekit token to join a voice room' })
  @ApiResponse({
    status: 200,
    description: 'Returns livekitToken, livekitWsUrl, and leftRoomIds (previous sessions auto-left)',
    type: CommSuccessResponseDto,
  })
  async join(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_JOIN, {
        userId: user.userId,
        orgId: user.orgId,
        userName: user.userId,
        authRole: user.role,
        roomId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/:roomId/leave')
  @ApiOperation({ summary: 'Leave a voice room' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async leave(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_LEAVE, {
        userId: user.userId,
        orgId: user.orgId,
        roomId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('voice/:roomId')
  @ApiOperation({ summary: 'End a voice room (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async endRoom(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_END_ROOM, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        roomId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('voice/:roomId/participants')
  @ApiOperation({ summary: 'List current participants in a voice room' })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async listParticipants(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_LIST_PARTICIPANTS, {
        userId: user.userId,
        orgId: user.orgId,
        roomId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/:roomId/mute/:targetId')
  @ApiOperation({ summary: 'Mute a participant in a voice room (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async muteParticipant(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Param('targetId') targetId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_MUTE_PARTICIPANT, {
        roomId,
        targetUserId: targetId,
        requesterId: user.userId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/:roomId/diagnostics')
  @ApiOperation({
    summary:
      'Report client-side ICE diagnostics for a voice room (RTT / loss / selected candidate-pair). Helps detect when calls fall back to TURN/relay or run with degraded media.',
    description:
      'Frontend should sample `RTCPeerConnection.getStats()` once it reaches `connected` and POST the *selected* candidate-pair (the one with `nominated=true, state=succeeded`). Fire-and-forget: the API always returns 200 even when the room or telemetry is silently dropped, so client UX is never blocked.',
  })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async submitDiagnostics(
    @CurrentUser() user: IAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: SubmitVoiceDiagnosticDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_DIAGNOSTIC, {
        userId: user.userId,
        orgId: user.orgId,
        roomId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('voice/dm/:targetUserId')
  @ApiOperation({ summary: 'Start a DM voice call with a user' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async startDm(
    @CurrentUser() user: IAuthUser,
    @Param('targetUserId') targetUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_START_DM, {
        userId: user.userId,
        orgId: user.orgId,
        userName: user.userId,
        authRole: user.role,
        targetUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

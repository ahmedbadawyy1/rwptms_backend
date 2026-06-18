import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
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
import { NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  GuestJoinMeetingDto,
  MeetingLivekitJoinResponseDto,
  MeetingPublicPreviewResponseDto,
} from './dto';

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

  @Get(':joinToken')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({
    summary: 'Preview meeting (no auth)',
    description:
      'Safe metadata for the guest join lobby. Returns `passcodeEnabled` boolean only — ' +
      'never returns the passcode value. Use before showing the guest join form at `/meet/join/:joinToken`.',
  })
  @ApiParam({
    name: 'joinToken',
    example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i',
    description: 'Token from the meeting `joinUrl` path segment.',
  })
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
  @ApiOperation({
    summary: 'Join meeting as guest (no auth)',
    description:
      'Anyone with the join link may call this endpoint. ' +
      'When `passcodeEnabled` was true on preview, include `passcode` in the body. ' +
      'Returns LiveKit token + WebSocket URL for the video client. ' +
      'Creates or updates a `meeting_participants` row with `joinSource: link`.',
  })
  @ApiParam({
    name: 'joinToken',
    example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i',
  })
  @ApiOkResponse({ type: MeetingLivekitJoinResponseDto })
  @ApiForbiddenResponse({
    type: ApiErrorEnvelopeDto,
    description: 'Wrong passcode (`INVALID_PASSCODE`) or outside join window (`TOO_EARLY` / `MEETING_ENDED`).',
  })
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
}

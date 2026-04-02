import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';

@ApiTags('Communication — Channels')
@ApiBearerAuth('access-token')
@Controller({ path: 'channels', version: '1' })
@UseGuards(JwtAuthGuard)
export class ChannelController {
  constructor(
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({ summary: 'List all channels the user has access to' })
  @ApiResponse({ status: 200 })
  async list(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_LIST, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post()
  @ApiOperation({ summary: 'Create a custom channel (manager+)' })
  @ApiResponse({ status: 201 })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() body: { name: string; description?: string; type?: string; memberIds?: string[] },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/voice')
  @ApiOperation({
    summary: 'List active voice rooms in this channel',
    description:
      'Use after page load / refresh to restore voice UI (Discord-style). Then call POST /v1/voice/:roomId/join with the returned room id.',
  })
  @ApiResponse({ status: 200 })
  async listActiveVoiceRooms(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.VOICE_LIST_BY_CHANNEL, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get channel detail with members' })
  @ApiResponse({ status: 200 })
  async get(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_GET, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update channel name/description (manager+)' })
  @ApiResponse({ status: 200 })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { name?: string; description?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Archive channel (org admin+)' })
  @ApiResponse({ status: 200 })
  async archive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Add user to channel (manager+)' })
  @ApiResponse({ status: 201 })
  async addMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { userId: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_ADD_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        targetUserId: body.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/members/:targetUserId')
  @ApiOperation({ summary: 'Remove user from channel (manager+)' })
  @ApiResponse({ status: 200 })
  async removeMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('targetUserId') targetUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_REMOVE_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        targetUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/read')
  @ApiOperation({ summary: 'Mark channel as read' })
  @ApiResponse({ status: 200 })
  async markRead(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_MARK_READ, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/pinned')
  @ApiOperation({ summary: 'Get pinned messages in channel' })
  @ApiResponse({ status: 200 })
  async pinned(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_GET_PINNED, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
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

@ApiTags('Communication — Messages')
@ApiBearerAuth('access-token')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class MessageController {
  constructor(
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('channels/:id/messages')
  @ApiOperation({ summary: 'Get messages in a channel (cursor-based pagination)' })
  @ApiResponse({ status: 200 })
  async list(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Query() query: { cursor?: string; limit?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_LIST, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        cursor: query.cursor,
        limit: query.limit ? Number(query.limit) : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('channels/:id/messages')
  @ApiOperation({ summary: 'Send a message to a channel' })
  @ApiResponse({ status: 201 })
  async send(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { content?: string; parentId?: string; mentions?: string[] },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_SEND, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('messages/search')
  @ApiOperation({ summary: 'Search messages across accessible channels' })
  @ApiResponse({ status: 200 })
  async search(
    @CurrentUser() user: IAuthUser,
    @Query() query: { q: string; channelId?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_SEARCH, {
        userId: user.userId,
        orgId: user.orgId,
        q: query.q,
        channelId: query.channelId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put('messages/:id')
  @ApiOperation({ summary: 'Edit own message' })
  @ApiResponse({ status: 200 })
  async edit(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { content: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_EDIT, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        content: body.content,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('messages/:id')
  @ApiOperation({ summary: 'Delete message (own or manager)' })
  @ApiResponse({ status: 200 })
  async delete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_DELETE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('messages/:id/reactions')
  @ApiOperation({ summary: 'Add or remove emoji reaction' })
  @ApiResponse({ status: 200 })
  async react(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { emoji: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_REACT, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        emoji: body.emoji,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('messages/:id/pin')
  @ApiOperation({ summary: 'Pin message in channel (manager+)' })
  @ApiResponse({ status: 200 })
  async pin(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { channelId: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_PIN, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        channelId: body.channelId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

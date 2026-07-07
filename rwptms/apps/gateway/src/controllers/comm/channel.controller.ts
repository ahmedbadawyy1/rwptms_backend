import {
  BadRequestException,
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
  HttpCode,
  HttpStatus,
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
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

type ChannelPeerInfo = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  displayName: string;
};

type CommChannelLike = {
  type?: string;
  peerUserId?: string | null;
  [key: string]: unknown;
};

@ApiTags('Communication — Channels')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'channels', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.CORE_CHAT)
export class ChannelController {
  constructor(
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private async resolveOrgId(user: IAuthUser): Promise<string> {
    let orgId = user.orgId ?? '';
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    return orgId;
  }

  private peerFromUser(u: {
    id: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  }): ChannelPeerInfo {
    const displayName =
      [u.firstName, u.lastName]
        .map((s) => s?.trim())
        .filter(Boolean)
        .join(' ')
        .trim() || u.email?.trim() || u.id;
    return {
      id: u.id,
      firstName: u.firstName ?? '',
      lastName: u.lastName ?? '',
      email: u.email ?? '',
      displayName,
    };
  }

  private async fetchPeerMap(
    user: IAuthUser,
    orgId: string,
    peerIds: string[],
  ): Promise<Map<string, ChannelPeerInfo>> {
    const map = new Map<string, ChannelPeerInfo>();
    const unique = [...new Set(peerIds)].filter(Boolean);
    await Promise.all(
      unique.map(async (id) => {
        try {
          const raw = await firstValueFrom(
            this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
              userId: user.userId,
              orgId,
              id,
            }),
          );
          const row = raw as {
            id: string;
            firstName?: string | null;
            lastName?: string | null;
            email?: string | null;
          };
          if (row?.id) map.set(id, this.peerFromUser(row));
        } catch {
          /* user missing or RPC error */
        }
      }),
    );
    return map;
  }

  private async enrichDirectChannel(
    user: IAuthUser,
    payload: CommChannelLike,
  ): Promise<CommChannelLike & { peer: ChannelPeerInfo | null }> {
    if (payload.type !== 'direct' || !payload.peerUserId) {
      return { ...payload, peer: null };
    }
    const orgId = await this.resolveOrgId(user);
    if (!orgId) return { ...payload, peer: null };
    const m = await this.fetchPeerMap(user, orgId, [payload.peerUserId]);
    return { ...payload, peer: m.get(payload.peerUserId) ?? null };
  }

  private async enrichDirectChannelList(
    user: IAuthUser,
    list: CommChannelLike[],
  ): Promise<Array<CommChannelLike & { peer: ChannelPeerInfo | null }>> {
    const peerIds = list
      .filter((c) => c.type === 'direct' && c.peerUserId)
      .map((c) => c.peerUserId as string);
    const orgId = await this.resolveOrgId(user);
    if (!orgId) {
      return list.map((c) => ({ ...c, peer: null }));
    }
    const peerMap = peerIds.length
      ? await this.fetchPeerMap(user, orgId, peerIds)
      : new Map<string, ChannelPeerInfo>();
    return list.map((c) => {
      if (c.type !== 'direct' || !c.peerUserId) {
        return { ...c, peer: null };
      }
      return { ...c, peer: peerMap.get(c.peerUserId) ?? null };
    });
  }

  @Get()
  @ApiOperation({ summary: 'List all channels the user has access to' })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async list(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_LIST, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    const rows = Array.isArray(data) ? data : [];
    const enriched = await this.enrichDirectChannelList(user, rows as CommChannelLike[]);
    return wrapResponse(enriched, undefined, this.reqId(req));
  }

  @Post()
  @ApiOperation({ summary: 'Create a custom channel (manager+)' })
  @ApiResponse({ status: 201, type: CommSuccessResponseDto })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: {
      name?: string;
      description?: string;
      type?: string;
      memberIds?: string[];
    } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException('name is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
        name: body.name.trim(),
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
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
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
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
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
    const enriched = await this.enrichDirectChannel(user, data as CommChannelLike);
    return wrapResponse(enriched, undefined, this.reqId(req));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update channel name/description (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { name?: string; description?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body || Object.keys(body).length === 0) {
      throw new BadRequestException(
        'Body is required. Provide name and/or description.',
      );
    }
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
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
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
  @ApiResponse({ status: 201, type: CommSuccessResponseDto })
  async addMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { userId?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.userId?.trim()) {
      throw new BadRequestException('userId is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_ADD_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        targetUserId: body.userId.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/members/:targetUserId')
  @ApiOperation({ summary: 'Remove user from channel (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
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
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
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
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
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

  @Put(':id/mute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mute or unmute a channel for the current user' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async mute(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { isMuted?: boolean } = {},
    @Req() req: { requestId?: string },
  ) {
    if (typeof body?.isMuted !== 'boolean') {
      throw new BadRequestException('isMuted must be boolean');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_MUTE, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        isMuted: body.isMuted,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('dm/:targetUserId')
  @ApiOperation({ summary: 'Get or create a DM channel with another user' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async getDm(
    @CurrentUser() user: IAuthUser,
    @Param('targetUserId') targetUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_GET_DM, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
      }),
    );
    const enriched = await this.enrichDirectChannel(user, data as CommChannelLike);
    return wrapResponse(enriched, undefined, this.reqId(req));
  }
}

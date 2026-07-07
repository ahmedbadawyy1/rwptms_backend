import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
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
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey, AllowsApiKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { WorkspaceOrApiKeyGuard } from '../../auth/workspace-or-api-key.guard';
import { OAuthScopeGuard } from '../../auth/oauth-scope.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PaginationDto } from '@rwptms/shared';
import type { IPaginationMeta } from '@rwptms/shared';
import {
  NotificationCollectionResponseDto,
  NotificationPaginatedResponseDto,
  NotificationSuccessResponseDto,
} from './dto/responses.dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notifications', version: '1' })
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(
    @Inject('NOTIF_SERVICE') private readonly notifClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread count' })
  @ApiResponse({ status: 200, description: 'Unread count', type: NotificationSuccessResponseDto })
  async getUnreadCount(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.GET_UNREAD_COUNT, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark as read' })
  @ApiResponse({ status: 200, description: 'Updated', type: NotificationSuccessResponseDto })
  async markRead(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.MARK_READ, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('mark-all-read')
  @ApiOperation({ summary: 'Mark all as read' })
  @ApiResponse({ status: 200, description: 'Updated', type: NotificationSuccessResponseDto })
  async markAllRead(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.MARK_ALL_READ, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/dismiss')
  @ApiOperation({ summary: 'Dismiss notification' })
  @ApiResponse({ status: 200, description: 'Updated', type: NotificationSuccessResponseDto })
  async dismiss(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.DISMISS, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Get notification preferences' })
  @ApiResponse({ status: 200, description: 'Preferences', type: NotificationSuccessResponseDto })
  async getPreferences(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.GET_PREFERENCES, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update notification preferences' })
  @ApiResponse({ status: 200, description: 'Updated', type: NotificationSuccessResponseDto })
  async updatePreferences(
    @CurrentUser() user: IAuthUser,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.UPDATE_PREFERENCES, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get()
  @ApiOperation({ summary: 'List notifications' })
  @ApiResponse({ status: 200, description: 'Paginated list', type: NotificationPaginatedResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query() query: PaginationDto & { unreadOnly?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        page: query.page,
        limit: query.limit,
        unreadOnly: query.unreadOnly === 'true',
      }),
    );
    return wrapResponse(
      (data as { data?: unknown }).data ?? data,
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req),
    );
  }

  @Get('webhooks')
  @UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
  @AllowsApiKey('webhooks:manage')
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'List webhooks' })
  @ApiResponse({ status: 200, description: 'Webhooks', type: NotificationCollectionResponseDto })
  async listWebhooks(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.LIST_WEBHOOKS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('webhooks')
  @UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
  @AllowsApiKey('webhooks:manage')
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'Create webhook' })
  @ApiResponse({ status: 201, description: 'Created', type: NotificationSuccessResponseDto })
  async createWebhook(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: { name?: string; url?: string; secret?: string; events?: string[] } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException('name is required');
    }
    if (!body.url?.trim()) {
      throw new BadRequestException('url is required');
    }
    if (!body.secret?.trim()) {
      throw new BadRequestException('secret is required');
    }
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.CREATE_WEBHOOK, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
        name: body.name.trim(),
        url: body.url.trim(),
        secret: body.secret.trim(),
        events: body.events ?? [],
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('webhooks/:id')
  @UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
  @AllowsApiKey('webhooks:manage')
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'Update webhook' })
  @ApiResponse({ status: 200, description: 'Updated', type: NotificationSuccessResponseDto })
  async updateWebhook(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: Partial<{
      name: string;
      url: string;
      secret: string;
      events: string[];
      isActive: boolean;
    }> = {},
    @Req() req: { requestId?: string },
  ) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException(
        'Body is required. Provide at least one field to update.',
      );
    }
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.UPDATE_WEBHOOK, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('webhooks/:id/test')
  @UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
  @AllowsApiKey('webhooks:manage')
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'Send test webhook' })
  @ApiResponse({ status: 200, description: 'Test sent', type: NotificationSuccessResponseDto })
  async testWebhook(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.TEST_WEBHOOK, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('webhooks/:id')
  @UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
  @AllowsApiKey('webhooks:manage')
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'Delete webhook' })
  @ApiResponse({ status: 200, description: 'Deleted', type: NotificationSuccessResponseDto })
  async deleteWebhook(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.DELETE_WEBHOOK, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('webhooks/:id/deliveries')
  @UseGuards(EntitlementGuard)
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'List webhook deliveries' })
  @ApiResponse({ status: 200, description: 'Deliveries', type: NotificationCollectionResponseDto })
  async listDeliveries(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Query() query: { limit?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.LIST_DELIVERIES, {
        userId: user.userId,
        orgId: user.orgId,
        webhookId: id,
        limit: query.limit,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('deliveries/:id/retry')
  @UseGuards(EntitlementGuard)
  @RequiresFeature(FeatureKey.INTEGRATIONS_WEBHOOKS)
  @ApiOperation({ summary: 'Retry webhook delivery' })
  @ApiResponse({ status: 200, description: 'Retry queued', type: NotificationSuccessResponseDto })
  async retryDelivery(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.RETRY_DELIVERY, {
        userId: user.userId,
        orgId: user.orgId,
        deliveryId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

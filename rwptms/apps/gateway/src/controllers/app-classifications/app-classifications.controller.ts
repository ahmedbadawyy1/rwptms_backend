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
import { CurrentUser, Roles, RolesGuard, UserRole, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiGatedControllerErrors } from '../../common/swagger/api-error.decorators';

@ApiTags('App Classifications')
@ApiBearerAuth('access-token')
@ApiGatedControllerErrors()
@Controller({ path: 'app-classifications', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.MONITOR_AGENT)
export class AppClassificationsController {
  constructor(
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  /** `pattern` in the API body is an alias for `matchPattern` (ILIKE, e.g. `%Chrome%`). */
  private normalizeClassificationBody(body: {
    appName?: string;
    category?: string;
    pattern?: string | null;
    matchPattern?: string | null;
  }) {
    const safeBody = body ?? {};
    const matchPattern =
      safeBody.matchPattern !== undefined
        ? safeBody.matchPattern
        : safeBody.pattern !== undefined
          ? safeBody.pattern
          : undefined;
    const out: {
      appName?: string;
      category?: string;
      matchPattern?: string | null;
    } = {};
    if (safeBody.appName !== undefined) out.appName = safeBody.appName;
    if (safeBody.category !== undefined) out.category = safeBody.category;
    if (matchPattern !== undefined) out.matchPattern = matchPattern;
    return out;
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List app classification rules' })
  @ApiResponse({ status: 200, description: 'Classification rules' })
  async list(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_CLASSIFICATIONS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('uncategorized')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Apps seen in activity with no classification rule' })
  @ApiResponse({ status: 200, description: 'Uncategorized apps (last 7 days usage)' })
  async listUncategorized(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_UNCATEGORIZED_APPS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('seen-apps')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Distinct app names observed for the organization' })
  @ApiResponse({ status: 200, description: 'App names' })
  async listSeenApps(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_SEEN_APP_NAMES, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('bulk')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Bulk create / update rules (use exact app names as reported by the agent/OS)',
  })
  @ApiResponse({ status: 200, description: 'Upserted rows' })
  async bulkUpsert(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: {
      items?: Array<{
        appName?: string;
        category?: string;
        pattern?: string | null;
        matchPattern?: string | null;
      }>;
    },
    @Req() req: { requestId?: string },
  ) {
    const items = (body?.items ?? []).map((b) =>
      this.normalizeClassificationBody(b),
    );
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.BULK_UPSERT_CLASSIFICATIONS, {
        userId: user.userId,
        orgId: user.orgId,
        items,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create / override app category rule' })
  @ApiResponse({ status: 200, description: 'Created' })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: {
      appName?: string;
      pattern?: string;
      matchPattern?: string | null;
      category?: string;
    } = {},
    @Req() req: { requestId?: string },
  ) {
    if (body.appName == null && body.pattern == null && body.matchPattern == null) {
      throw new BadRequestException(
        'Body is required. Provide appName and (pattern or matchPattern).',
      );
    }
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.CREATE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        ...this.normalizeClassificationBody(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update classification rule' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      appName?: string;
      pattern?: string;
      matchPattern?: string | null;
      category?: string;
    } = {},
    @Req() req: { requestId?: string },
  ) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException(
        'Body is required. Provide at least one field to update.',
      );
    }
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.UPDATE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...this.normalizeClassificationBody(body),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Remove classification rule' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  async delete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.DELETE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

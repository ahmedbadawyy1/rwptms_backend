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
import { CurrentUser, Roles, RolesGuard, UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';

@ApiTags('App Classifications')
@ApiBearerAuth('access-token')
@Controller({ path: 'app-classifications', version: '1' })
@UseGuards(JwtAuthGuard)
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
    const matchPattern =
      body.matchPattern !== undefined
        ? body.matchPattern
        : body.pattern !== undefined
          ? body.pattern
          : undefined;
    const out: {
      appName?: string;
      category?: string;
      matchPattern?: string | null;
    } = {};
    if (body.appName !== undefined) out.appName = body.appName;
    if (body.category !== undefined) out.category = body.category;
    if (matchPattern !== undefined) out.matchPattern = matchPattern;
    return out;
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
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

  @Post('bulk')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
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
    const items = (body.items ?? []).map((b) =>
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
  @Roles(UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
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
    },
    @Req() req: { requestId?: string },
  ) {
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
  @Roles(UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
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
    },
    @Req() req: { requestId?: string },
  ) {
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
  @Roles(UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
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

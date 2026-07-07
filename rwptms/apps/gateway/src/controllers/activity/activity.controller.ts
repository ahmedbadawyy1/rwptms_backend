import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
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
import {
  ActivityAppUsageResponseDto,
  ActivityTodayResponseDto,
} from './dto/responses.dto';
import { ApiGatedControllerErrors } from '../../common/swagger/api-error.decorators';

@ApiTags('Activity')
@ApiBearerAuth('access-token')
@ApiGatedControllerErrors()
@Controller({ path: 'activity', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.MONITOR_AGENT)
@Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
export class ActivityController {
  constructor(
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({ summary: 'Query activity logs (manager)' })
  @ApiResponse({ status: 200, description: 'Paginated activity' })
  async listActivity(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      page?: number;
      limit?: number;
      userId?: string;
      startDate?: string;
      endDate?: string;
      appName?: string;
      category?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('me/today')
  @Roles(UserRole.EMPLOYEE)
  @ApiOperation({ summary: 'Live activity stream for current user today' })
  @ApiQuery({
    name: 'timezone',
    required: false,
    example: 'Africa/Cairo',
    description: 'IANA timezone; defaults to UTC.',
  })
  @ApiResponse({
    status: 200,
    description: 'Today activity by hour',
    type: ActivityTodayResponseDto,
  })
  async getMyTodayActivity(
    @CurrentUser() user: IAuthUser,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_TODAY_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: user.userId,
        timezone: timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('me/apps')
  @Roles(UserRole.EMPLOYEE)
  @ApiOperation({ summary: 'App usage breakdown for current user (date range)' })
  @ApiQuery({
    name: 'startDate',
    required: false,
    example: '2026-04-01',
    description: 'Local date in YYYY-MM-DD. Optional.',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    example: '2026-04-19',
    description: 'Local date in YYYY-MM-DD. Optional.',
  })
  @ApiQuery({
    name: 'timezone',
    required: false,
    example: 'Africa/Cairo',
    description: 'IANA timezone used with date filters; defaults to UTC.',
  })
  @ApiResponse({
    status: 200,
    description: 'App usage summary',
    type: ActivityAppUsageResponseDto,
  })
  async getMyAppUsage(
    @CurrentUser() user: IAuthUser,
    @Query() query: { startDate?: string; endDate?: string; timezone?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_APP_USAGE, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: user.userId,
        startDate: query.startDate,
        endDate: query.endDate,
        timezone: query.timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':userId/today')
  @ApiOperation({ summary: 'Live activity stream for employee today' })
  @ApiResponse({ status: 200, description: 'Today activity by hour' })
  async getTodayActivity(
    @CurrentUser() user: IAuthUser,
    @Param('userId') userId: string,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_TODAY_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: userId,
        timezone: timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':userId/apps')
  @ApiOperation({ summary: 'App usage breakdown for user (date range)' })
  @ApiResponse({ status: 200, description: 'App usage summary' })
  async getAppUsage(
    @CurrentUser() user: IAuthUser,
    @Param('userId') userId: string,
    @Query() query: { startDate?: string; endDate?: string; timezone?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_APP_USAGE, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: userId,
        startDate: query.startDate,
        endDate: query.endDate,
        timezone: query.timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

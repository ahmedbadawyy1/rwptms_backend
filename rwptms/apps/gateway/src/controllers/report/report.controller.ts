import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Post,
  Patch,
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
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ReportQueryDto } from './dto';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@Controller({ path: 'reports', version: '1' })
@UseGuards(JwtAuthGuard)
export class ReportController {
  constructor(
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('me')
  @ApiOperation({ summary: 'Get my report' })
  @ApiResponse({ status: 200, description: 'My productivity report' })
  async getMyReport(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_MY_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * Runs the same daily aggregation as the 23:50 cron for the signed-in user only.
   * Optional `date` (YYYY-MM-DD), defaults to today UTC. Use to test `/reports/me` data.
   */
  @Post('me/generate-daily')
  @ApiOperation({
    summary: 'Generate daily productivity + app usage rows now (single user, one day)',
  })
  @ApiResponse({ status: 200, description: 'Aggregates written; use GET /reports/me to read' })
  async generateDailyNow(
    @CurrentUser() user: IAuthUser,
    @Query('date') date: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GENERATE_DAILY_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        date: date?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('tasks/performance')
  @ApiOperation({
    summary: 'Per-task performance for the signed-in user (or another user for managers)',
  })
  @ApiResponse({ status: 200, description: 'Task performance rows' })
  async getTasksPerformance(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const requested =
      query.userId?.trim() && query.userId.trim() !== user.userId
        ? query.userId.trim()
        : user.userId;
    if (requested !== user.userId) {
      const elevated = [
        UserRole.MANAGER,
        UserRole.ORG_ADMIN,
        UserRole.SUPER_ADMIN,
      ].includes(user.role as UserRole);
      if (!elevated) {
        throw new ForbiddenException(
          'Only managers and org admins can view another user’s task performance',
        );
      }
    }
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_TASKS_PERFORMANCE, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: requested,
        startDate: query.startDate,
        endDate: query.endDate,
        period: query.period,
        timezone: query.timezone,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('user/:userId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get user report' })
  @ApiResponse({ status: 200, description: 'User report' })
  async getUserReport(
    @CurrentUser() user: IAuthUser,
    @Param('userId') targetUserId: string,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_USER_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('productivity/team/all')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org productivity report (all teams)' })
  @ApiResponse({ status: 200, description: 'Org report for all teams' })
  async getProductivityTeamAll(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_ORG_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('team/:teamId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get team report' })
  @ApiResponse({ status: 200, description: 'Team report' })
  async getTeamReport(
    @CurrentUser() user: IAuthUser,
    @Param('teamId') teamId: string,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_TEAM_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        teamId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('org')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org report' })
  @ApiResponse({ status: 200, description: 'Org report' })
  async getOrgReport(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_ORG_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('productivity/org')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org productivity report (alias)' })
  @ApiResponse({ status: 200, description: 'Org report' })
  async getProductivityOrg(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_ORG_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('apps/:userId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'App usage breakdown for one user' })
  @ApiResponse({ status: 200, description: 'App usage breakdown' })
  async getAppUsageBreakdown(
    @CurrentUser() user: IAuthUser,
    @Param('userId') targetUserId: string,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_APP_USAGE_BREAKDOWN, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
        startDate: query.startDate,
        endDate: query.endDate,
        period: query.period,
        timezone: query.timezone,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timeline/:userId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Full-day activity timeline for user' })
  @ApiResponse({ status: 200, description: 'Activity timeline by hour' })
  async getActivityTimeline(
    @CurrentUser() user: IAuthUser,
    @Param('userId') targetUserId: string,
    @Query() query: { date?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_ACTIVITY_TIMELINE, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
        date: query.date,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('comparison')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Compare multiple employees' })
  @ApiResponse({ status: 200, description: 'Side-by-side comparison' })
  async getComparison(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto & { userIds?: string },
    @Req() req: { requestId?: string },
  ) {
    const userIds = query.userIds
      ? query.userIds
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : [];
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_COMPARISON, {
        userId: user.userId,
        orgId: user.orgId,
        userIds,
        startDate: query.startDate,
        endDate: query.endDate,
        period: query.period,
        timezone: query.timezone,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('manager-dashboard')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Manager dashboard' })
  @ApiResponse({ status: 200, description: 'Dashboard data' })
  async managerDashboard(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.MANAGER_DASHBOARD, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('export')
  @ApiOperation({ summary: 'Queue export' })
  @ApiResponse({ status: 200, description: 'Export queued' })
  async queueExport(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Body() body: { format?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.QUEUE_EXPORT, {
        ...query,
        ...body,
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('export/:exportId')
  @ApiOperation({ summary: 'Get export status' })
  @ApiResponse({ status: 200, description: 'Export status' })
  async getExportStatus(
    @CurrentUser() user: IAuthUser,
    @Param('exportId') exportId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_EXPORT_STATUS, {
        userId: user.userId,
        orgId: user.orgId,
        exportId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('alerts')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List alerts' })
  @ApiResponse({ status: 200, description: 'Paginated alerts' })
  async listAlerts(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_ALERTS, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('thresholds')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create threshold' })
  @ApiResponse({ status: 200, description: 'Created' })
  async createThreshold(
    @CurrentUser() user: IAuthUser,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.CREATE_THRESHOLD, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('thresholds/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update threshold' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updateThreshold(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UPDATE_THRESHOLD, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('thresholds/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete threshold' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  async deleteThreshold(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.DELETE_THRESHOLD, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

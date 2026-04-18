import {
  BadRequestException,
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
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  ReportCollectionResponseDto,
  ReportPaginatedResponseDto,
  ReportPaginationQueryDto,
  ReportQueryDto,
  ReportSuccessResponseDto,
  UpsertProductivityTargetDto,
  buildUpsertTargetNatsPayload,
} from './dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@ApiOkResponse({ type: ReportSuccessResponseDto })
@ApiCreatedResponse({ type: ReportSuccessResponseDto })
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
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
  @ApiResponse({ status: 200, description: 'My productivity report', type: ReportSuccessResponseDto })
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

  @Get('compliance/me')
  @ApiOperation({ summary: 'Get my compliance report' })
  @ApiResponse({ status: 200, description: 'My compliance report', type: ReportSuccessResponseDto })
  async getMyCompliance(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_MY_COMPLIANCE, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('explain-score')
  @ApiOperation({ summary: 'Explain my daily productivity score' })
  @ApiResponse({ status: 200, description: 'Score explanation', type: ReportSuccessResponseDto })
  async explainMyScore(
    @CurrentUser() user: IAuthUser,
    @Query('date') date: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.EXPLAIN_SCORE, {
        userId: user.userId,
        orgId: user.orgId,
        date: date?.trim(),
        authRole: user.role,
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
  @ApiResponse({ status: 200, description: 'Aggregates written; use GET /reports/me to read', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Daily aggregation result', type: ReportSuccessResponseDto })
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
  @ApiResponse({ status: 200, description: 'Task performance rows', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Task performance result', type: ReportSuccessResponseDto })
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
  @ApiResponse({ status: 200, description: 'User report', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'User report data', type: ReportSuccessResponseDto })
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
  @ApiResponse({ status: 200, description: 'Org report for all teams', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Organization productivity summary', type: ReportSuccessResponseDto })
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
  @ApiResponse({ status: 200, description: 'Team report', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Team productivity report', type: ReportSuccessResponseDto })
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

  @Get('compliance/team/:teamId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get team compliance report' })
  @ApiResponse({ status: 200, description: 'Team compliance report', type: ReportSuccessResponseDto })
  async getTeamCompliance(
    @CurrentUser() user: IAuthUser,
    @Param('teamId') teamId: string,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_TEAM_COMPLIANCE, {
        userId: user.userId,
        orgId: user.orgId,
        teamId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('team-benchmark')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Team benchmark and percentile' })
  @ApiResponse({ status: 200, description: 'Team benchmark result', type: ReportSuccessResponseDto })
  async getTeamBenchmark(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.TEAM_BENCHMARK, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('org')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org report' })
  @ApiResponse({ status: 200, description: 'Org report', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Organization report', type: ReportSuccessResponseDto })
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

  @Get('compliance/org')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org compliance report' })
  @ApiResponse({ status: 200, description: 'Organization compliance report', type: ReportSuccessResponseDto })
  async getOrgCompliance(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_ORG_COMPLIANCE, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('analytics/advanced')
  @ApiOperation({ summary: 'Advanced productivity analytics for signed-in user' })
  @ApiResponse({ status: 200, description: 'Advanced analytics', type: ReportSuccessResponseDto })
  async getAdvancedAnalytics(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.ADVANCED_ANALYTICS, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('targets')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List productivity targets' })
  @ApiResponse({ status: 200, description: 'Targets list', type: ReportCollectionResponseDto })
  async listTargets(
    @CurrentUser() user: IAuthUser,
    @Query('teamId') teamId: string | undefined,
    @Query('userId') targetUserId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_TARGETS, {
        userId: user.userId,
        orgId: user.orgId,
        teamId: teamId?.trim(),
        targetUserId: targetUserId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('targets')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Create or update productivity target',
    description:
      'Accepts legacy fields (`expectedStoryPoints`, `expectedTasks`, `teamId`, `targetUserId`) or portal fields (`metric`, `value`, `scope`, `effectiveFrom`). Metrics containing "task" map `value` to expected tasks; otherwise to story points.',
  })
  @ApiBody({ type: UpsertProductivityTargetDto })
  async upsertTarget(
    @CurrentUser() user: IAuthUser,
    @Body() body: UpsertProductivityTargetDto,
    @Req() req: { requestId?: string },
  ) {
    if (body.scope === 'team' && !body.teamId?.trim()) {
      throw new BadRequestException(
        'teamId is required when scope is "team"',
      );
    }
    if (
      body.scope === 'user' &&
      !(body.targetUserId?.trim() || body.userId?.trim())
    ) {
      throw new BadRequestException(
        'userId or targetUserId is required when scope is "user"',
      );
    }
    const mapped = buildUpsertTargetNatsPayload(body);
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UPSERT_TARGET, {
        userId: user.userId,
        orgId: user.orgId,
        ...mapped,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('productivity/org')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get org productivity report (alias)' })
  @ApiResponse({ status: 200, description: 'Org report', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Organization productivity report', type: ReportSuccessResponseDto })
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
  @ApiResponse({ status: 200, description: 'App usage breakdown', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'App usage breakdown data', type: ReportSuccessResponseDto })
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
        authRole: user.role,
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
  @ApiResponse({ status: 200, description: 'Activity timeline by hour', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Activity timeline data', type: ReportSuccessResponseDto })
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
        authRole: user.role,
        date: query.date,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('comparison')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Compare multiple employees' })
  @ApiResponse({ status: 200, description: 'Side-by-side comparison', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Comparison result', type: ReportSuccessResponseDto })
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
        authRole: user.role,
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
  @ApiResponse({ status: 200, description: 'Dashboard data', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Manager dashboard', type: ReportSuccessResponseDto })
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
  @ApiOperation({
    summary:
      'Queue PDF/CSV export (same filters as GET export-data: userId, teamId, dates)',
  })
  @ApiQuery({
    name: 'userId',
    required: false,
    description: 'Limit export to one employee (managers / own id only).',
  })
  @ApiQuery({
    name: 'teamId',
    required: false,
    description: 'Limit export to team members (managers / org admins only).',
  })
  @ApiResponse({ status: 200, description: 'Export queued', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Export job queued', type: ReportSuccessResponseDto })
  async queueExport(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Body() body: { format?: string },
    @Req() req: { requestId?: string },
  ) {
    const { userId: employeeUserId, teamId, ...range } = query;
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.QUEUE_EXPORT, {
        ...range,
        ...body,
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        targetUserId: employeeUserId,
        teamId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('export-data')
  @ApiOperation({
    summary:
      'Productivity export (JSON) — same dataset as PDF/CSV; optional userId (one employee) or teamId (managers)',
  })
  @ApiQuery({
    name: 'userId',
    required: false,
    description:
      'Filter to this employee’s rows. Non-managers may only use their own id.',
  })
  @ApiQuery({
    name: 'teamId',
    required: false,
    description: 'Filter to this team’s members. Managers / org admins only.',
  })
  @ApiResponse({
    status: 200,
    description: 'Taskio productivity export bundle',
    type: ReportSuccessResponseDto,
  })
  async getProductivityExportData(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const { userId: employeeUserId, teamId, ...range } = query;
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_PRODUCTIVITY_EXPORT_DATA, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        targetUserId: employeeUserId,
        teamId,
        ...range,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('export/:exportId')
  @ApiOperation({ summary: 'Get export status' })
  @ApiResponse({ status: 200, description: 'Export status', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Export status result', type: ReportSuccessResponseDto })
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

  @Get('export/:exportId/download')
  @ApiOperation({ summary: 'Get signed download URL for report export (PDF/CSV)' })
  @ApiResponse({ status: 200, description: 'Signed download URL', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Signed download URL result', type: ReportSuccessResponseDto })
  async getExportDownloadUrl(
    @CurrentUser() user: IAuthUser,
    @Param('exportId') exportId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_EXPORT_DOWNLOAD_URL, {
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
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated alerts', type: ReportPaginatedResponseDto })
  async listAlerts(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportPaginationQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_ALERTS, {
        userId: user.userId,
        orgId: user.orgId,
        page: query.page,
        limit: query.limit,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('thresholds')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List KPI thresholds' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiResponse({
    status: 200,
    description: 'Paginated thresholds',
    type: ReportPaginatedResponseDto,
  })
  async listThresholds(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportPaginationQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_THRESHOLDS, {
        userId: user.userId,
        orgId: user.orgId,
        page: query.page,
        limit: query.limit,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('thresholds')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create threshold' })
  @ApiResponse({ status: 200, description: 'Created', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Threshold created', type: ReportSuccessResponseDto })
  async createThreshold(
    @CurrentUser() user: IAuthUser,
    @Body() body: Record<string, unknown> = {},
    @Req() req: { requestId?: string },
  ) {
    const metricNameRaw = body?.metricName;
    if (typeof metricNameRaw !== 'string' || !metricNameRaw.trim()) {
      throw new BadRequestException('metricName is required');
    }
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.CREATE_THRESHOLD, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
        metricName: metricNameRaw.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('thresholds/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update threshold' })
  @ApiResponse({ status: 200, description: 'Updated', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Threshold updated', type: ReportSuccessResponseDto })
  async updateThreshold(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, unknown> = {},
    @Req() req: { requestId?: string },
  ) {
    if (Object.keys(body).length === 0) {
      throw new BadRequestException(
        'Body is required. Provide at least one field to update.',
      );
    }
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
  @ApiResponse({ status: 200, description: 'Deleted', type: ReportSuccessResponseDto })
  @ApiResponse({ status: 200, description: 'Threshold deleted', type: ReportSuccessResponseDto })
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

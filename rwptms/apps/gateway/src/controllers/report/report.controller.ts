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
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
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
import { reportPeriodToIsoDateRange, NATS_PATTERNS } from '@rwptms/shared';
import type { Cache } from 'cache-manager';
import { CurrentUser, Roles, RolesGuard, RequiresFeature, EntitlementGuard, FeatureKey, AuditAction } from '@rwptms/shared';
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
  TriggerOrgDailyDigestDto,
  TriggerOrgDailyDigestResponseDto,
  UpsertProductivityTargetDto,
  buildUpsertTargetNatsPayload,
} from './dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@ApiOkResponse({ type: ReportSuccessResponseDto })
@ApiCreatedResponse({ type: ReportSuccessResponseDto })
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'reports', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY)
export class ReportController {
  constructor(
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  /** Employees always export their own rows; managers may omit userId for org-wide. */
  private resolveExportTargetUserId(
    user: IAuthUser,
    requestedUserId?: string,
  ): string | undefined {
    const elevated = ['manager', 'org_admin', 'super_admin'].includes(user.role);
    const trimmed = requestedUserId?.trim();
    if (!elevated) return user.userId;
    return trimmed || undefined;
  }

  @Get('me')
  @ApiOperation({
    summary: 'Get my productivity report',
    description:
      'Returns the signed-in user’s daily productivity rows + app usage summaries for the selected period, ' +
      'plus a best-effort **`taskSummary`** (assigned-to KPIs) for the same period. If task-svc is unavailable, ' +
      '`taskSummary` is `null` and `taskSummaryError` is set (UI should show "Temporarily unavailable" without breaking the page).',
  })
  @ApiQuery({
    name: 'period',
    required: false,
    example: 'this_week',
    description: 'today | this_week | this_month | custom (default: today). When not custom, dates are derived from `timezone`.',
  })
  @ApiQuery({ name: 'startDate', required: false, example: '2026-05-01' })
  @ApiQuery({ name: 'endDate', required: false, example: '2026-05-07' })
  @ApiQuery({ name: 'timezone', required: false, example: 'Africa/Cairo' })
  @ApiResponse({
    status: 200,
    description: 'My productivity report (with task summary block)',
    schema: {
      example: {
        success: true,
        data: {
          productivityReports: [
            {
              userId: '7c3f1e85-2d45-4f1a-93bb-f7f14c2c91a9',
              organizationId: '0c1...',
              reportDate: '2026-05-06',
              period: 'day',
              totalWorkSecs: 28800,
              activeSecs: 21600,
              idleSecs: 7200,
              productivityPct: '75.00',
              policyAdjustedProductivityScore: '72.40',
              attendanceStatus: 'present',
              isLate: false,
              scoreConfidence: 'high',
              fairnessFlags: [],
            },
          ],
          appUsageSummaries: [
            { reportDate: '2026-05-06', appName: 'VS Code', appCategory: 'productive', totalSecs: 12600, pctOfDay: '43.75' },
            { reportDate: '2026-05-06', appName: 'Slack', appCategory: 'communication', totalSecs: 3600, pctOfDay: '12.50' },
          ],
          taskSummary: {
            startDate: '2026-05-01',
            endDate: '2026-05-07',
            timezone: 'Africa/Cairo',
            scope: 'assigned_to',
            userId: '7c3f1e85-2d45-4f1a-93bb-f7f14c2c91a9',
            tasksStarted: 6,
            tasksCompleted: 4,
            tasksOverdue: 1,
            estimatedHours: 24,
            actualHours: 28.5,
            efficiency: 0.84,
            dataQuality: { pctMissingEstimates: 16.7, pctMissingTimeLogs: 0 },
            dataConfidence: 1,
            confidenceReasons: [],
          },
          taskSummaryError: null,
        },
        request_id: 'd7a1...',
      },
    },
  })
  async getMyReport(
    @CurrentUser() user: IAuthUser,
    @Query() query: ReportQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const reportPromise = firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_MY_REPORT, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );

    // Task summary is best-effort; never break /reports/me if task-svc is down.
    const tz = query.timezone?.trim() || 'UTC';
    const resolved =
      query.period && String(query.period).toLowerCase().trim() !== 'custom'
        ? reportPeriodToIsoDateRange(query.period, tz, query.startDate, query.endDate)
        : {
            startDate: query.startDate?.trim() || reportPeriodToIsoDateRange('today', tz).startDate,
            endDate: query.endDate?.trim() || reportPeriodToIsoDateRange('today', tz).endDate,
          };
    const { startDate, endDate } = resolved;

    const cacheKey = `reports:me:taskSummary:${user.orgId}:${user.userId}:assigned_to:${startDate}:${endDate}:${tz}`;
    const taskSummaryPromise = (async () => {
      try {
        const cached = await this.cache.get(cacheKey);
        if (cached) return { taskSummary: cached, taskSummaryError: null as string | null };
        const taskSummary = await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.GET_RANGE_STATS, {
            userId: user.userId,
            orgId: user.orgId,
            authRole: user.role,
            targetUserId: user.userId,
            scope: 'assigned_to',
            startDate,
            endDate,
            timezone: tz,
            compareToPrevious: false,
          }),
        );
        await this.cache.set(cacheKey, taskSummary, 10 * 60 * 1000);
        return { taskSummary, taskSummaryError: null as string | null };
      } catch {
        return { taskSummary: null, taskSummaryError: 'unavailable' };
      }
    })();

    const [data, taskBits] = await Promise.all([reportPromise, taskSummaryPromise]);
    return wrapResponse(
      {
        ...(data as Record<string, unknown>),
        ...taskBits,
      },
      undefined,
      this.reqId(req),
    );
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
  @ApiOperation({
    summary: 'Explain my daily productivity score',
    description:
      'Returns the score breakdown for the signed-in user on a given calendar day. Always responds 200 — when no ' +
      'productivity row exists yet (e.g. asking for "today" before the 23:50 cron, or a non-working day), `hasData` is `false`, ' +
      '`score` is `null`, and `reason` is `no_report_for_date` so the UI can render a clean empty state instead of an error.',
  })
  @ApiQuery({
    name: 'date',
    required: false,
    example: '2026-05-06',
    description: 'Calendar day in user/server timezone (YYYY-MM-DD). Defaults to today.',
  })
  @ApiResponse({
    status: 200,
    description: 'Score explanation',
    schema: {
      example: {
        success: true,
        data: {
          date: '2026-05-06',
          hasData: true,
          reason: null,
          score: 72.4,
          confidence: 'high',
          confidenceReasons: [],
          fairnessFlags: [],
          requiresHumanReview: false,
          factors: [
            { key: 'active', label: 'Active time', valuePct: 75 },
            { key: 'focus', label: 'Focus time', valuePct: 62 },
            { key: 'task_efficiency', label: 'Task delivery', valuePct: 50 },
            { key: 'idle_penalty', label: 'Idle penalty', valuePct: 5, isPenalty: true },
          ],
          explanation: {
            activePct: 75,
            focusPct: 62,
            taskEfficiencyPct: 50,
            idlePenaltyPct: 5,
            storyPointsCompleted: 8,
            expectedStoryPoints: 10,
            overtimeSecs: 0,
            target: null,
            policySnapshot: { attendanceStatus: 'present', expectedShiftSecs: 28800, workMode: 'office' },
            fairnessFlags: [],
          },
          text: 'Your productivity = 72% | Active 75% | Focus 62% | Tasks 50% | Idle penalty -5%',
        },
        request_id: 'd7a1...',
      },
    },
  })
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

  /**
   * Re-fire the per-org manager daily-digest email for one date. Identical
   * pipeline to the 23:50 UTC nightly cron (`report.org_daily_digest_ready`
   * → notif-svc → manager email with PDF attached). Bypasses the in-memory
   * dedupe set so admins can re-send after a fix.
   *
   * Authorization:
   *   - `org_admin` may only target their own organization (mismatched `orgId` → 403).
   *   - `super_admin` may target any organization (`orgId` required).
   */
  @Post('admin/trigger-org-daily-digest')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Re-send the per-org manager daily-digest email for one date',
    description:
      'Replays the nightly digest pipeline for a single org+date. Use to backfill ' +
      'a missed/failed run, or to re-send to managers/admins after a config fix. ' +
      'The actual email send happens asynchronously via notif-svc; this endpoint ' +
      'returns synchronously once the digest event is published.',
  })
  @ApiBody({ type: TriggerOrgDailyDigestDto })
  @ApiResponse({
    status: 200,
    description: 'Digest emit outcome',
    type: TriggerOrgDailyDigestResponseDto,
  })
  async triggerOrgDailyDigest(
    @CurrentUser() user: IAuthUser,
    @Body() body: TriggerOrgDailyDigestDto,
    @Req() req: { requestId?: string },
  ) {
    let targetOrgId = body.orgId?.trim() || user.orgId;
    if (user.role === UserRole.ORG_ADMIN) {
      if (body.orgId && body.orgId.trim() !== user.orgId) {
        throw new ForbiddenException(
          'Org admins can only trigger digests for their own organization',
        );
      }
      targetOrgId = user.orgId;
    }

    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.TRIGGER_ORG_DAILY_DIGEST, {
        orgId: targetOrgId,
        date: body.date,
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

  @Get('execution-score')
  @ApiOperation({
    summary: 'Get unified execution score',
    description:
      'Combines attendance compliance, productivity, and task completion into one weighted score.',
  })
  @ApiResponse({
    status: 200,
    description: 'Execution score result',
    type: ReportSuccessResponseDto,
  })
  async getExecutionScore(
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
          'Only managers and admins can view another user execution score',
        );
      }
    }

    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_EXECUTION_SCORE, {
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

  @Get('drilldown')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Manager drill-down for one user + one day',
    description:
      'Returns a per-day explainability payload for a single user: productivity report row (with split attendance & ' +
      'productivity), top app usage, day-level task summary (assigned-to), and an `explainability` block with ' +
      'scoring components and fairness flags. Manager / org admin / super admin only.',
  })
  @ApiQuery({
    name: 'userId',
    required: true,
    example: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f',
    description: 'Target user UUID inside the same organization.',
  })
  @ApiQuery({
    name: 'date',
    required: true,
    example: '2026-05-06',
    description: 'Calendar day in `timezone` (YYYY-MM-DD).',
  })
  @ApiQuery({
    name: 'timezone',
    required: false,
    example: 'Africa/Cairo',
    description: 'IANA timezone (default: UTC).',
  })
  @ApiResponse({
    status: 200,
    description: 'Drill-down payload',
    schema: {
      example: {
        success: true,
        data: {
          userId: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f',
          date: '2026-05-06',
          timezone: 'Africa/Cairo',
          productivityReport: {
            reportDate: '2026-05-06',
            totalWorkSecs: 28800,
            activeSecs: 21600,
            idleSecs: 7200,
            productivityPct: '75.00',
            policyAdjustedProductivityScore: '72.40',
            attendanceStatus: 'present',
            isLate: false,
            scoreConfidence: 'high',
            fairnessFlags: [],
          },
          topApps: [
            { appName: 'VS Code', appCategory: 'productive', totalSecs: 12600, pctOfDay: '43.75' },
            { appName: 'Slack', appCategory: 'communication', totalSecs: 3600, pctOfDay: '12.50' },
            { appName: 'Chrome', appCategory: 'neutral', totalSecs: 2400, pctOfDay: '8.33' },
          ],
          taskSummary: {
            startDate: '2026-05-06',
            endDate: '2026-05-06',
            timezone: 'Africa/Cairo',
            scope: 'assigned_to',
            tasksStarted: 2,
            tasksCompleted: 1,
            tasksOverdue: 0,
            estimatedHours: 6,
            actualHours: 5.5,
            efficiency: 1.09,
            dataQuality: { pctMissingEstimates: 0, pctMissingTimeLogs: 0 },
            dataConfidence: 1,
            confidenceReasons: [],
          },
          explainability: {
            attendanceCompliancePct: 100,
            attendanceExempt: false,
            productivityScoreValue: 72.4,
            productivityScoreLabel: '72.4',
            components: {
              activeRatio: 0.75,
              focusRatio: 0.62,
              taskDelivery: 0.5,
              idlePenalty: 0.05,
            },
            fairnessFlags: [],
            confidenceReasons: [],
          },
        },
        request_id: 'd7a1...',
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Validation error (missing/invalid `userId` or `date`).',
    type: ApiErrorEnvelopeDto,
  })
  @ApiEntitlementForbiddenResponse()
  async drilldownDay(
    @CurrentUser() user: IAuthUser,
    @Query('userId') targetUserId: string,
    @Query('date') date: string,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const t = targetUserId?.trim();
    const d = date?.trim();
    if (!t || !d) throw new BadRequestException('userId and date are required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    const tz = timezone?.trim() || 'UTC';
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_DRILLDOWN_DAY, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: t,
        date: d,
        timezone: tz,
        authRole: user.role,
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
  @ApiOperation({
    summary: 'Advanced productivity analytics for signed-in user',
    description:
      'Returns trends, consistency score, burnout risk, and best working hours over the requested period. Always 200 — ' +
      'when no rows exist for the range, `hasData` is `false` and arrays are empty (UI should render an empty state).',
  })
  @ApiQuery({ name: 'period', required: false, example: 'this_week' })
  @ApiQuery({ name: 'startDate', required: false, example: '2026-05-01' })
  @ApiQuery({ name: 'endDate', required: false, example: '2026-05-07' })
  @ApiQuery({ name: 'timezone', required: false, example: 'Africa/Cairo' })
  @ApiResponse({
    status: 200,
    description: 'Advanced analytics',
    schema: {
      example: {
        success: true,
        data: {
          hasData: true,
          reason: null,
          trends: [
            { date: '2026-05-01', score: 68, overtimeSecs: 0 },
            { date: '2026-05-02', score: 74, overtimeSecs: 1800 },
            { date: '2026-05-03', score: 71, overtimeSecs: 0 },
          ],
          burnoutRisk: 'low',
          consistencyScore: 92.4,
          bestWorkingHours: [{ label: '09:00-12:00', confidence: 'medium' }],
        },
        request_id: 'd7a1...',
      },
    },
  })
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
  @RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY, FeatureKey.REPORTS_EXPORTS)
  @AuditAction('report.exported', 'report')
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
        targetUserId: this.resolveExportTargetUserId(user, employeeUserId),
        teamId: ['manager', 'org_admin', 'super_admin'].includes(user.role)
          ? teamId
          : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('export-data')
  @RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY, FeatureKey.REPORTS_EXPORTS)
  @ApiOperation({
    summary:
      'Productivity export (JSON) — same dataset as PDF/CSV; optional userId (one employee) or teamId (managers)',
    description:
      'Returns the manager/admin "Reports & Export" bundle in JSON. Each row exposes **attendance compliance** and ' +
      '**productivity score** as separate fields so the UI / PDF can show them side-by-side. The bundle also includes ' +
      '`attendanceSummary` and `productivitySummary` aggregates (productivity averages exclude exempt days).',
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
  @ApiQuery({ name: 'startDate', required: false, example: '2026-05-01' })
  @ApiQuery({ name: 'endDate', required: false, example: '2026-05-07' })
  @ApiQuery({ name: 'timezone', required: false, example: 'Africa/Cairo' })
  @ApiResponse({
    status: 200,
    description: 'Taskio productivity export bundle (split metrics + summaries)',
    schema: {
      example: {
        success: true,
        data: {
          range: { startDate: '2026-05-01', endDate: '2026-05-07', timezone: 'Africa/Cairo' },
          rows: [
            {
              userId: '7c3f1e85-2d45-4f1a-93bb-f7f14c2c91a9',
              userName: 'Jane Doe',
              reportDate: '2026-05-06',
              attendanceStatus: 'present',
              isLate: false,
              attendanceCompliancePct: 100,
              attendanceExempt: false,
              productivityScoreValue: 72.4,
              productivityScoreLabel: '72.4',
              activeSecs: 21600,
              idleSecs: 7200,
              tasksCompleted: 4,
              scoreConfidence: 'high',
            },
            {
              userId: '7c3f1e85-2d45-4f1a-93bb-f7f14c2c91a9',
              userName: 'Jane Doe',
              reportDate: '2026-05-07',
              attendanceStatus: 'leave',
              isLate: false,
              attendanceCompliancePct: 100,
              attendanceExempt: true,
              productivityScoreValue: null,
              productivityScoreLabel: 'N/A',
              activeSecs: 0,
              idleSecs: 0,
              tasksCompleted: 0,
              scoreConfidence: 'n/a',
            },
          ],
          attendanceSummary: {
            present: 5,
            late: 0,
            absent: 0,
            leave: 1,
            holiday: 1,
            offDay: 0,
            complianceAvgPct: 100,
          },
          productivitySummary: {
            avgScore: 71.2,
            p10: 58,
            p50: 73,
            p90: 84,
            lowConfidenceRatePct: 0,
            excludedExemptDays: 2,
          },
        },
        request_id: 'd7a1...',
      },
    },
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
        targetUserId: this.resolveExportTargetUserId(user, employeeUserId),
        teamId: ['manager', 'org_admin', 'super_admin'].includes(user.role)
          ? teamId
          : undefined,
        ...range,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('export/:exportId')
  @RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY, FeatureKey.REPORTS_EXPORTS)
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
  @RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY, FeatureKey.REPORTS_EXPORTS)
  @ApiOperation({
    summary: 'Get signed download URL for a report export (PDF/CSV)',
    description:
      'Returns a short-lived signed URL pointing at the rendered file in object storage. Use `disposition=inline` ' +
      'to open the PDF in the browser\'s built-in viewer (iframe / new tab); use `disposition=attachment` (default) ' +
      'to force a Save dialog. The signed URL is valid for 24h.',
  })
  @ApiQuery({
    name: 'disposition',
    required: false,
    enum: ['inline', 'attachment'],
    example: 'inline',
    description: 'inline = preview in browser viewer; attachment = force download (default).',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed download URL',
    schema: {
      example: {
        success: true,
        data: {
          exportId: 'a3a1f1c0-aaaa-4bbb-8ccc-dddd11112222',
          format: 'pdf',
          filename: 'taskio-productivity-a3a1f1c0.pdf',
          contentType: 'application/pdf',
          disposition: 'inline',
          downloadUrl: 'https://s3.amazonaws.com/.../taskio-productivity-a3a1f1c0.pdf?X-Amz-...',
          expiresInSec: 86400,
        },
        request_id: 'd7a1...',
      },
    },
  })
  async getExportDownloadUrl(
    @CurrentUser() user: IAuthUser,
    @Param('exportId') exportId: string,
    @Query('disposition') disposition: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const dispo: 'inline' | 'attachment' =
      String(disposition ?? '').toLowerCase() === 'inline' ? 'inline' : 'attachment';
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GET_EXPORT_DOWNLOAD_URL, {
        userId: user.userId,
        orgId: user.orgId,
        exportId,
        disposition: dispo,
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

  @Get('planned-vs-actual')
  @UseGuards(RolesGuard)
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Planned vs actual hours by issue' })
  @ApiQuery({ name: 'projectId', required: true })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiQuery({ name: 'userId', required: false })
  async plannedVsActual(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('userId') filterUserId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PLANNED_VS_ACTUAL, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        from,
        to,
        filterUserId: filterUserId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('utilization')
  @UseGuards(RolesGuard)
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Approved hours utilization and cost' })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiQuery({ name: 'userId', required: false })
  async utilization(
    @CurrentUser() user: IAuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('userId') filterUserId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UTILIZATION, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        from,
        to,
        filterUserId: filterUserId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('billable-by-project')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Billable vs non-billable approved hours by project' })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiQuery({ name: 'projectId', required: false })
  async billableByProject(
    @CurrentUser() user: IAuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('projectId') projectId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.BILLABLE_BY_PROJECT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        from,
        to,
        projectId: projectId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('productivity-privacy')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get productivity privacy mode' })
  async getProductivityPrivacy(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PRODUCTIVITY_PRIVACY_GET, {
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('productivity-privacy')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update productivity privacy mode' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['full', 'aggregate', 'off'] },
      },
    },
  })
  async updateProductivityPrivacy(
    @CurrentUser() user: IAuthUser,
    @Body() body: { mode: 'full' | 'aggregate' | 'off' },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PRODUCTIVITY_PRIVACY_UPDATE, {
        orgId: user.orgId,
        authRole: user.role,
        mode: body.mode,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadedFile } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiQuery,
  ApiUnauthorizedResponse,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import type { Response } from 'express';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { TaskAttachmentStorageService } from './task-attachment-storage.service';
import { NATS_PATTERNS } from '@rwptms/shared';
import type { IPaginationMeta } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, UserRole, RequiresFeature, EntitlementGuard, FeatureKey, AuditAction, AllowsApiKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { WorkspaceOrApiKeyGuard } from '../../auth/workspace-or-api-key.guard';
import { OAuthScopeGuard } from '../../auth/oauth-scope.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import {
  CreateTaskDto,
  UpdateTaskDto,
  ChangeStatusDto,
  ReorderTaskDto,
  RankTaskDto,
  BulkUpdateTasksDto,
  CreateCommentDto,
  AddDependencyDto,
  SearchIssuesDto,
  AssignIssueDto,
  AddWorklogDto,
  AddWatcherDto,
  AddIssueLinkDto,
  TaskCollectionResponseDto,
  TaskPaginatedResponseDto,
  TaskSuccessResponseDto,
} from './dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Tasks')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  TaskSuccessResponseDto,
  TaskCollectionResponseDto,
  TaskPaginatedResponseDto,
)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({
  description: 'Missing/invalid access token.',
  type: ApiErrorEnvelopeDto,
})
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'tasks', version: '1' })
@UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.CORE_PM)
export class TaskController {
  constructor(
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    private readonly config: ConfigService,
    private readonly attachmentStorage: TaskAttachmentStorageService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Range-level task KPIs (assigned-to) for a user',
    description:
      'Returns task delivery KPIs for a user over an inclusive date range, interpreted as **calendar days in `timezone`**. ' +
      'Designed for the "My Report" task summary card and the manager drill-down. Cached at the gateway for ~10 minutes per ' +
      '`(orgId,userId,scope,startDate,endDate,timezone,compareToPrevious)` key.',
  })
  @ApiQuery({
    name: 'startDate',
    required: true,
    example: '2026-05-01',
    description: 'Inclusive range start (YYYY-MM-DD).',
  })
  @ApiQuery({
    name: 'endDate',
    required: true,
    example: '2026-05-07',
    description: 'Inclusive range end (YYYY-MM-DD).',
  })
  @ApiQuery({
    name: 'timezone',
    required: true,
    example: 'Africa/Cairo',
    description: 'IANA timezone used to compute calendar-day boundaries.',
  })
  @ApiQuery({
    name: 'scope',
    required: false,
    example: 'assigned_to',
    description: 'Currently only `assigned_to` is supported (default).',
  })
  @ApiQuery({
    name: 'userId',
    required: false,
    example: '7c3f1e85-2d45-4f1a-93bb-f7f14c2c91a9',
    description:
      'Target user UUID. Self by default; only manager/org_admin/super_admin can request another user.',
  })
  @ApiQuery({
    name: 'compareToPrevious',
    required: false,
    example: 'true',
    description:
      'When `true`, includes a `compareToPrevious` block with deltas vs the previous same-length range.',
  })
  @ApiResponse({
    status: 200,
    description: 'Task stats',
    schema: {
      example: {
        success: true,
        data: {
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
          dataQuality: {
            pctMissingEstimates: 16.7,
            pctMissingTimeLogs: 0,
          },
          dataConfidence: 1,
          confidenceReasons: [],
          compareToPrevious: {
            previousStartDate: '2026-04-24',
            previousEndDate: '2026-04-30',
            tasksCompletedDeltaPct: 33.33,
            actualHoursDeltaPct: 12.5,
          },
        },
        request_id: 'd7a1...',
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Validation error (missing/invalid dates, timezone, or scope).',
    type: ApiErrorEnvelopeDto,
  })
  @ApiEntitlementForbiddenResponse()
  async getTaskStats(
    @CurrentUser() user: IAuthUser,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('timezone') timezone: string,
    @Query('scope') scope: string | undefined,
    @Query('userId') targetUserId: string | undefined,
    @Query('compareToPrevious') compareToPrevious: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const s = startDate?.trim();
    const e = endDate?.trim();
    const tz = timezone?.trim();
    if (!s || !e || !tz) {
      throw new BadRequestException('startDate, endDate, and timezone are required');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
      throw new BadRequestException('startDate/endDate must be YYYY-MM-DD');
    }
    const requested =
      targetUserId?.trim() && targetUserId.trim() !== user.userId
        ? targetUserId.trim()
        : user.userId;
    const elevated = [UserRole.MANAGER, UserRole.ORG_ADMIN].includes(
      user.role as UserRole,
    );
    if (requested !== user.userId && !elevated) {
      throw new BadRequestException('Only managers and org admins can view another user');
    }

    const sc = (scope?.trim() || 'assigned_to').toLowerCase();
    const compare = String(compareToPrevious ?? '').toLowerCase() === 'true';
    const cacheKey = `tasks:stats:${user.orgId}:${requested}:${sc}:${s}:${e}:${tz}:${compare ? 'cmp1' : 'cmp0'}`;
    const cached = await this.cache.get(cacheKey);
    if (cached) return wrapResponse(cached, undefined, this.reqId(req));

    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_RANGE_STATS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        targetUserId: requested,
        scope: sc,
        startDate: s,
        endDate: e,
        timezone: tz,
        compareToPrevious: compare,
      }),
    );
    // 10 minutes cache (configurable later)
    await this.cache.set(cacheKey, data, 10 * 60 * 1000);
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('sprint-stats')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({
    summary: 'Sprint progress (story points, completed counts)',
  })
  @ApiQuery({ name: 'projectId', required: true, example: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f' })
  @ApiQuery({ name: 'sprintId', required: true, example: '9f97077b-f83d-4798-adde-cc2ba4e95a38' })
  @ApiResponse({ status: 200, description: 'Sprint statistics', type: TaskSuccessResponseDto })
  async sprintStats(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string,
    @Query('sprintId') sprintId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send('task.sprint_stats', {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        sprintId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get()
  @AllowsApiKey('tasks:read')
  @ApiOperation({
    summary:
      'List tasks (filter: project, assignee, status, priority, sprint, backlog, label)',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated task list',
    schema: { $ref: getSchemaPath(TaskPaginatedResponseDto) },
  })
  @ApiQuery({ name: 'projectId', required: true })
  @ApiQuery({ name: 'assigneeId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'sprintId', required: false })
  @ApiQuery({ name: 'inBacklog', required: false, description: 'true/false' })
  @ApiQuery({ name: 'label', required: false })
  @ApiQuery({ name: 'issueType', required: false })
  @ApiQuery({ name: 'epicId', required: false })
  @ApiQuery({ name: 'page', required: false, example: '1' })
  @ApiQuery({ name: 'limit', required: false, example: '25' })
  @ApiQuery({ name: 'archived', required: false, description: 'true/false' })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('sprintId') sprintId?: string,
    @Query('inBacklog') inBacklog?: string,
    @Query('label') label?: string,
    @Query('issueType') issueType?: string,
    @Query('epicId') epicId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('archived') archived?: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        assigneeId,
        status,
        priority,
        sprintId,
        inBacklog: inBacklog === 'true' || inBacklog === '1',
        label,
        issueType,
        epicId,
        page: page != null ? Number(page) : undefined,
        limit: limit != null ? Number(limit) : undefined,
        archived: archived === 'true' || archived === '1',
      }),
    );
    const result = data as {
      data: unknown[];
      meta: { total: number; page: number; limit: number; totalPages: number };
    };
    const meta: IPaginationMeta | undefined = result.meta
      ? {
          ...result.meta,
          hasNext: result.meta.page < result.meta.totalPages,
          hasPrev: result.meta.page > 1,
        }
      : undefined;
    return wrapResponse(result.data, meta, req ? this.reqId(req) : undefined);
  }

  @Get('archived')
  @ApiOperation({ summary: 'List archived tasks for a project' })
  @ApiResponse({
    status: 200,
    description: 'Paginated archived task list',
    schema: { $ref: getSchemaPath(TaskPaginatedResponseDto) },
  })
  @ApiQuery({ name: 'projectId', required: true })
  @ApiQuery({ name: 'assigneeId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'sprintId', required: false })
  @ApiQuery({ name: 'label', required: false })
  @ApiQuery({ name: 'page', required: false, example: '1' })
  @ApiQuery({ name: 'limit', required: false, example: '25' })
  async listArchived(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('sprintId') sprintId?: string,
    @Query('label') label?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        assigneeId,
        status,
        priority,
        sprintId,
        label,
        page: page != null ? Number(page) : undefined,
        limit: limit != null ? Number(limit) : undefined,
        archived: true,
      }),
    );
    const result = data as {
      data: unknown[];
      meta: { total: number; page: number; limit: number; totalPages: number };
    };
    const meta: IPaginationMeta | undefined = result.meta
      ? {
          ...result.meta,
          hasNext: result.meta.page < result.meta.totalPages,
          hasPrev: result.meta.page > 1,
        }
      : undefined;
    return wrapResponse(result.data, meta, req ? this.reqId(req) : undefined);
  }

  @Get('schedule')
  @AllowsApiKey('tasks:read')
  @ApiOperation({
    summary: 'Gantt schedule: hierarchical tree, dependencies, milestones, baselines',
  })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'from', required: false, example: '2026-07-01' })
  @ApiQuery({ name: 'to', required: false, example: '2026-07-31' })
  @ApiQuery({
    name: 'includeUndated',
    required: false,
    description: 'Default true when projectId set — include issues without dates for hierarchy',
  })
  async getSchedule(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('includeUndated') includeUndated: string | undefined,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_SCHEDULE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        from,
        to,
        includeUndated:
          includeUndated === undefined
            ? undefined
            : includeUndated === 'true' || includeUndated === '1',
      }),
    );
    return wrapResponse(data, undefined, req ? this.reqId(req) : undefined);
  }

  @Post('baselines/capture')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Copy current start/due into baseline fields (planned snapshot)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['projectId'],
      properties: {
        projectId: { type: 'string', format: 'uuid' },
        issueIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      },
    },
  })
  async captureBaselines(
    @CurrentUser() user: IAuthUser,
    @Body() body: { projectId: string; issueIds?: string[] },
    @Req() req?: { requestId?: string },
  ) {
    if (!body?.projectId) {
      throw new BadRequestException('projectId is required');
    }
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.CAPTURE_BASELINES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: body.projectId,
        issueIds: body.issueIds,
      }),
    );
    return wrapResponse(data, undefined, req ? this.reqId(req) : undefined);
  }

  @Get('critical-path')
  @AllowsApiKey('tasks:read')
  @ApiOperation({ summary: 'Critical path (longest dependency chain) for a project' })
  @ApiQuery({ name: 'projectId', required: true })
  async getCriticalPath(
    @CurrentUser() user: IAuthUser,
    @Query('projectId', new ParseUUIDPipe({ version: '4' })) projectId: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_CRITICAL_PATH, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
      }),
    );
    return wrapResponse(data, undefined, req ? this.reqId(req) : undefined);
  }

  @Get('search')
  @ApiOperation({ summary: 'Search issues by RWQL / filters' })
  @ApiResponse({
    status: 200,
    description: 'Paginated issue search results',
    schema: { $ref: getSchemaPath(TaskPaginatedResponseDto) },
  })
  async searchIssues(
    @CurrentUser() user: IAuthUser,
    @Query() query: SearchIssuesDto,
    @Req() req?: { requestId?: string },
  ) {
    const raw = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.SEARCH_ISSUES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...query,
        page: query.page != null ? Number(query.page) : undefined,
        limit: query.limit != null ? Number(query.limit) : undefined,
      }),
    );
    const result = raw as {
      data: unknown[];
      meta?: { total: number; page: number; limit: number; totalPages: number };
    };
    const meta = result.meta
      ? {
          ...result.meta,
          hasNext: result.meta.page < result.meta.totalPages,
          hasPrev: result.meta.page > 1,
        }
      : undefined;
    return wrapResponse(result.data, meta, req ? this.reqId(req) : undefined);
  }

  @Post()
  @AllowsApiKey('tasks:write')
  @HttpCode(HttpStatus.CREATED)
  @AuditAction('task.created', 'task')
  @ApiOperation({ summary: 'Create task' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: TaskSuccessResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation error',
    type: ApiErrorEnvelopeDto,
  })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk update tasks (assignee, status, sprint)' })
  @ApiResponse({ status: 200, description: 'Bulk update result', type: TaskSuccessResponseDto })
  async bulkUpdate(
    @CurrentUser() user: IAuthUser,
    @Body() dto: BulkUpdateTasksDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.BULK_UPDATE_ISSUES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueIds: dto.issueIds,
        updates: dto.updates,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * Sub-path PATCH routes must be declared before `@Get(':id')` / `@Patch(':id')`
   * so Express/Nest does not treat `reorder` as part of a greedy `:id` match.
   * Use one `@Patch()` per handler — duplicate decorators on one method can fail to register all paths.
   */
  @Patch(':id/rank')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'Set rank and optionally sprint (backlog ↔ sprint)' })
  @ApiResponse({ status: 200, description: 'Task rank updated', type: TaskSuccessResponseDto })
  async rankTask(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: RankTaskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.RANK_ISSUE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        rank: dto.rank,
        sprintId: dto.sprintId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Change task status' })
  @ApiResponse({
    status: 200,
    description: 'Status updated',
    type: TaskSuccessResponseDto,
  })
  async changeStatus(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ChangeStatusDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.CHANGE_STATUS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/reorder')
  @ApiOperation({ summary: 'Reorder task within/between columns' })
  @ApiResponse({
    status: 200,
    description: 'Reordered',
    type: TaskSuccessResponseDto,
  })
  async reorder(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.reorderTask(user, id, dto, req);
  }

  @Patch(':id/position')
  @ApiOperation({ summary: 'Reorder task (alias of /reorder)' })
  @ApiResponse({
    status: 200,
    description: 'Reordered',
    type: TaskSuccessResponseDto,
  })
  async reorderByPosition(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.reorderTask(user, id, dto, req);
  }

  private async reorderTask(
    user: IAuthUser,
    id: string,
    dto: ReorderTaskDto,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send('task.reorder', {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * More specific than `@Patch(':id')` — use if PATCH /v1/tasks/:uuid returns 404 (proxy/client quirk).
   */
  @Patch(':id/update')
  @ApiOperation({
    summary: 'Update task fields (PATCH alias path)',
    description: 'Same body as PATCH /v1/tasks/:id.',
  })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: TaskSuccessResponseDto,
  })
  async updatePatchSuffix(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  @Put(':id/update')
  @ApiOperation({ summary: 'Update task fields (PUT alias path)' })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: TaskSuccessResponseDto,
  })
  async updatePutSuffix(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  /**
   * Do not combine `@Put` + `@Patch` on one method — some Nest versions only bind one verb.
   */
  @Patch(':id')
  @AuditAction('task.updated', 'task')
  @ApiOperation({ summary: 'Update task fields (PATCH)' })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: TaskSuccessResponseDto,
  })
  async updatePatch(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update task fields (PUT)' })
  @ApiResponse({ status: 200, description: 'Updated', type: TaskSuccessResponseDto })
  async updatePut(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  @Get(':id/activity')
  @ApiOperation({ summary: 'Issue activity / audit log (JP-004)' })
  @ApiResponse({
    status: 200,
    description: 'Paginated activity entries',
    type: TaskPaginatedResponseDto,
  })
  @ApiQuery({ name: 'limit', required: false, example: '50' })
  @ApiQuery({ name: 'offset', required: false, example: '0' })
  async getIssueActivity(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Req() req?: { requestId?: string },
  ) {
    const raw = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST_ISSUE_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        issueId: id,
        authRole: user.role,
        limit: limit != null ? Number(limit) : undefined,
        offset: offset != null ? Number(offset) : undefined,
      }),
    );
    const result = raw as {
      data: unknown[];
      meta: { total: number };
    };
    const lim = limit != null ? Number(limit) : 50;
    const off = offset != null ? Number(offset) : 0;
    const page = Math.floor(off / lim) + 1;
    const totalPages = Math.max(1, Math.ceil((result.meta?.total ?? 0) / lim));
    return wrapResponse(
      result.data,
      {
        total: result.meta?.total ?? result.data.length,
        page,
        limit: lim,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
      req ? this.reqId(req) : undefined,
    );
  }

  private async applyTaskUpdate(
    user: IAuthUser,
    id: string,
    dto: UpdateTaskDto,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get task by ID' })
  @ApiResponse({
    status: 200,
    description: 'Task details',
    type: TaskSuccessResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Not found',
    type: ApiErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Issue/task not found.',
    type: ApiErrorEnvelopeDto,
  })
  async getById(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Archive task (Manager)' })
  @ApiResponse({
    status: 200,
    description: 'Archived',
    type: TaskSuccessResponseDto,
  })
  async archiveDelete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/archive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Archive task (Manager) — alias POST' })
  @ApiResponse({
    status: 200,
    description: 'Archived',
    type: TaskSuccessResponseDto,
  })
  async archive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/recurrence')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Set or clear recurrence rule on a task' })
  async setRecurrence(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { rule: Record<string, unknown> | null },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.SET_RECURRENCE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        rule: body.rule ?? null,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/unarchive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Unarchive task (restore soft-deleted issue)' })
  @ApiResponse({
    status: 200,
    description: 'Unarchived',
    type: TaskSuccessResponseDto,
  })
  async unarchive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UNARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add comment' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: TaskSuccessResponseDto,
  })
  async addComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: CreateCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put(':id/comments/:commentId')
  @Patch(':id/comments/:commentId')
  @ApiOperation({ summary: 'Edit own comment' })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: TaskSuccessResponseDto,
  })
  async updateComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Body() dto: CreateCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPDATE_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        commentId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({ summary: 'Delete comment' })
  @ApiResponse({
    status: 200,
    description: 'Deleted',
    type: TaskSuccessResponseDto,
  })
  async deleteComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        commentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/attachments')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'File to upload',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'Upload file attachment (multipart)' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: TaskSuccessResponseDto,
  })
  async uploadAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @UploadedFile()
    file: {
      buffer?: Buffer;
      originalname?: string;
      mimetype?: string;
      size?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException(
        'File is required. Use multipart/form-data with key "file".',
      );
    }
    const safeName = (file.originalname || 'file').replace(
      /[^a-zA-Z0-9._-]/g,
      '_',
    );
    const filename = `${uuidv4()}-${safeName}`;
    const storagePath = `uploads/task-attachments/${id}/${filename}`;

    await this.attachmentStorage.upload(
      file.buffer,
      storagePath,
      file.mimetype ?? undefined,
    );

    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPLOAD_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        fileName: file.originalname || 'file',
        fileSize: file.size,
        fileType: file.mimetype ?? null,
        storagePath,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/attachments/:attachId/download')
  @ApiOperation({ summary: 'Download attachment file' })
  @ApiResponse({
    status: 200,
    description: 'File stream',
    type: TaskSuccessResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Not found',
    type: ApiErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Attachment metadata or binary object not found.',
    type: ApiErrorEnvelopeDto,
  })
  async downloadAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('attachId') attachId: string,
    @Res() res: Response,
  ) {
    const attachment = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        attachId,
      }),
    );
    const raw = String(attachment.fileName ?? 'download').trim();
    const safeAscii =
      raw
        .replace(/[^\x20-\x7e]/g, '_')
        .replace(/["\\]/g, '_')
        .replace(/^\.+/, '') || 'download';
    res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"`);

    if (TaskAttachmentStorageService.isMinioPath(attachment.storagePath)) {
      const stream = await this.attachmentStorage.getStream(
        attachment.storagePath,
      );
      if (!stream) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'File not found in storage' },
        });
        return;
      }
      stream.pipe(res);
      return;
    }

    const uploadDir =
      this.config.get<string>('UPLOAD_DIR') ?? join(process.cwd(), 'uploads');
    const absolutePath = join(uploadDir, attachment.storagePath);
    if (!existsSync(absolutePath)) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'File not found on server' },
      });
      return;
    }
    createReadStream(absolutePath).pipe(res);
  }

  @Delete(':id/attachments/:attachId')
  @ApiOperation({ summary: 'Remove attachment' })
  @ApiResponse({
    status: 200,
    description: 'Removed',
    type: TaskSuccessResponseDto,
  })
  async deleteAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('attachId') attachId: string,
    @Req() req: { requestId?: string },
  ) {
    const attachment = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        attachId,
      }),
    );
    if (
      attachment?.storagePath &&
      TaskAttachmentStorageService.isMinioPath(attachment.storagePath)
    ) {
      await this.attachmentStorage.delete(attachment.storagePath);
    }
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        taskId: id,
        attachId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Get task history' })
  @ApiResponse({
    status: 200,
    description: 'History entries',
    type: TaskPaginatedResponseDto,
  })
  async getHistory(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_HISTORY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/dependencies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add dependency' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: TaskSuccessResponseDto,
  })
  async addDependency(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddDependencyDto,
    @Req() req: { requestId?: string },
  ) {
    const dependsOnId = dto.dependsOnId ?? dto.dependsOnTaskId;
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_DEPENDENCY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        dependsOnId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/dependencies/:depId')
  @ApiOperation({ summary: 'Remove dependency' })
  @ApiResponse({
    status: 200,
    description: 'Removed',
    type: TaskSuccessResponseDto,
  })
  async deleteDependency(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('depId') depId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_DEPENDENCY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        depId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/assignee')
  @ApiOperation({ summary: 'Assign issue to a user (or unassign with null)' })
  @ApiResponse({
    status: 200,
    description: 'Issue assignment updated',
    type: TaskSuccessResponseDto,
  })
  async assignIssue(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AssignIssueDto,
    @Req() req: { requestId?: string },
  ) {
    const assigneeId = dto.assigneeId ?? null;
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ASSIGN_ISSUE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        assigneeId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/worklogs')
  @ApiOperation({ summary: 'Log work on issue' })
  @ApiResponse({
    status: 201,
    description: 'Worklog created',
    type: TaskSuccessResponseDto,
  })
  async addWorklog(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddWorklogDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_WORKLOG, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/worklogs')
  @ApiOperation({ summary: 'List issue worklogs' })
  @ApiResponse({
    status: 200,
    description: 'Worklog list',
    type: TaskPaginatedResponseDto,
  })
  async listWorklogs(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST_WORKLOGS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/watchers')
  @ApiOperation({ summary: 'Add issue watcher' })
  @ApiResponse({
    status: 201,
    description: 'Watcher added',
    type: TaskSuccessResponseDto,
  })
  async addWatcher(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddWatcherDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_WATCHER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        watchUserId: dto.watchUserId ?? user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/watchers')
  @ApiOperation({ summary: 'List issue watchers' })
  async listWatchers(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST_WATCHERS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        id,
      }),
    );
    return wrapResponse(
      (data as { data?: unknown }).data ?? data,
      undefined,
      this.reqId(req),
    );
  }

  @Delete(':id/watchers/:watchUserId')
  @ApiOperation({ summary: 'Remove issue watcher' })
  @ApiResponse({
    status: 200,
    description: 'Watcher removed',
    type: TaskSuccessResponseDto,
  })
  async removeWatcher(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('watchUserId') watchUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.REMOVE_WATCHER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        watchUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/links')
  @ApiOperation({ summary: 'Add issue link' })
  @ApiResponse({
    status: 201,
    description: 'Issue link added',
    type: TaskSuccessResponseDto,
  })
  async addIssueLink(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddIssueLinkDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_ISSUE_LINK, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        targetIssueId: dto.targetIssueId,
        linkType: dto.linkType,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/links/:linkId')
  @ApiOperation({ summary: 'Remove issue link' })
  @ApiResponse({
    status: 200,
    description: 'Issue link removed',
    type: TaskSuccessResponseDto,
  })
  async removeIssueLink(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.REMOVE_ISSUE_LINK, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        issueId: id,
        linkId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, UserRole, RequiresFeature, EntitlementGuard, FeatureKey, AllowsApiKey, AuditAction } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { WorkspaceOrApiKeyGuard } from '../../auth/workspace-or-api-key.guard';
import { OAuthScopeGuard } from '../../auth/oauth-scope.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { type IPaginationMeta } from '@rwptms/shared';
import {
  CreateProjectDto,
  UpdateProjectDto,
  ListProjectsQueryDto,
  CreateColumnDto,
  UpdateColumnDto,
  ReorderColumnsDto,
  AddMemberDto,
  CompleteSprintDto,
  CreateSprintDto,
  UpdateBoardDto,
  CreateVersionDto,
  UpdateVersionDto,
  CreateMilestoneDto,
  UpdateMilestoneDto,
  CreateRiskDto,
  UpdateRiskDto,
  TeamMembersPreviewRequestDto,
  UpdateProjectOwnershipDto,
  ProjectCollectionResponseDto,
  ProjectOverviewResponseDto,
  ProjectPaginatedResponseDto,
  ProjectStatsResponseDto,
  ProjectSuccessResponseDto,
} from './dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Projects')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  ProjectSuccessResponseDto,
  ProjectCollectionResponseDto,
  ProjectOverviewResponseDto,
  ProjectPaginatedResponseDto,
  ProjectStatsResponseDto,
)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({
  description: 'Missing/invalid access token.',
  type: ApiErrorEnvelopeDto,
})
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'projects', version: '1' })
@UseGuards(WorkspaceOrApiKeyGuard, OAuthScopeGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.CORE_PM)
export class ProjectController {
  constructor(
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create project' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: ProjectSuccessResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation error',
    type: ApiErrorEnvelopeDto,
  })
  @AuditAction('project.created', 'project')
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateProjectDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('from-template')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create project from built-in template' })
  async createFromTemplate(
    @CurrentUser() user: IAuthUser,
    @Body() body: { templateSlug: string; name: string; key?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_FROM_TEMPLATE, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('templates')
  @ApiOperation({ summary: 'List built-in project templates' })
  async listTemplates(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_PROJECT_TEMPLATES, {}),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('teams/members-preview')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary: 'Preview members resolved from selected team ids',
  })
  @ApiBody({ type: TeamMembersPreviewRequestDto })
  @ApiResponse({
    status: 200,
    description: 'Resolved members for team assignment UI',
    type: ProjectSuccessResponseDto,
  })
  async previewTeamMembers(
    @CurrentUser() user: IAuthUser,
    @Body() body: TeamMembersPreviewRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const teamIds = [...new Set((body.teamIds ?? []).map((id) => String(id)))];
    const teams = await Promise.all(
      teamIds.map(async (teamId) => {
        const res = (await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.LIST_USERS, {
            userId: user.userId,
            orgId: user.orgId,
            teamId,
            page: 1,
            limit: 500,
          }),
        ).catch(() => ({ data: [] }))) as { data?: Array<Record<string, unknown>> };
        const members = Array.isArray(res.data)
          ? res.data.map((u) => ({
              userId: String(u.id ?? ''),
              email: String(u.email ?? ''),
              firstName: String(u.firstName ?? ''),
              lastName: String(u.lastName ?? ''),
              selected: true,
            }))
          : [];
        return { teamId, members };
      }),
    );
    return wrapResponse(
      {
        teamIds,
        teams,
      },
      undefined,
      this.reqId(req),
    );
  }

  @Get()
  @AllowsApiKey('projects:read')
  @ApiOperation({ summary: 'List projects' })
  @ApiResponse({
    status: 200,
    description: 'Paginated list with team-size metrics',
    schema: {
      allOf: [{ $ref: getSchemaPath(ProjectPaginatedResponseDto) }],
      example: {
        success: true,
        data: [
          {
            id: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f',
            name: 'Website Redesign',
            status: 'active',
            orgId: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a',
            createdAt: '2026-04-17T08:00:00.000Z',
            startDate: '2026-04-20',
            targetDate: '2026-06-30',
            memberCount: 6,
          },
        ],
        meta: {
          total: 12,
          page: 1,
          limit: 20,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
          avgTeamSize: 5.25,
          activeProjects: 10,
          overdueTasks: 9,
        },
      },
    },
  })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query() query: ListProjectsQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        page: query.page,
        limit: query.limit,
        status: query.status,
        search: query.search,
      }),
    );
    return wrapResponse(
      (data as { data?: unknown }).data ?? data,
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req),
    );
  }

  @Post('sprints/:sprintId/start')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Start sprint' })
  @ApiResponse({ status: 200, description: 'Sprint started', type: ProjectSuccessResponseDto })
  async startSprint(
    @CurrentUser() user: IAuthUser,
    @Param('sprintId', new ParseUUIDPipe({ version: '4' })) sprintId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.START_SPRINT, {
        userId: user.userId,
        orgId: user.orgId,
        sprintId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('sprints/:sprintId/complete')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Complete sprint' })
  @ApiBody({ type: CompleteSprintDto })
  @ApiResponse({ status: 200, description: 'Sprint completed', type: ProjectSuccessResponseDto })
  async completeSprint(
    @CurrentUser() user: IAuthUser,
    @Param('sprintId', new ParseUUIDPipe({ version: '4' })) sprintId: string,
    @Body() body: CompleteSprintDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.COMPLETE_SPRINT, {
        userId: user.userId,
        orgId: user.orgId,
        sprintId,
        velocity: body?.velocity,
        incompleteIssueStrategy: body?.incompleteIssueStrategy,
        nextSprintId: body?.nextSprintId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('sprints/:sprintId/cancel')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'Cancel sprint' })
  async cancelSprint(
    @CurrentUser() user: IAuthUser,
    @Param('sprintId', new ParseUUIDPipe({ version: '4' })) sprintId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CANCEL_SPRINT, {
        userId: user.userId,
        orgId: user.orgId,
        sprintId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('sprints/:sprintId/archive')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'Archive sprint' })
  async archiveSprint(
    @CurrentUser() user: IAuthUser,
    @Param('sprintId', new ParseUUIDPipe({ version: '4' })) sprintId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.ARCHIVE_SPRINT, {
        userId: user.userId,
        orgId: user.orgId,
        sprintId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/sprints')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'List sprints for project' })
  @ApiResponse({
    status: 200,
    description: 'Sprint collection',
    type: ProjectPaginatedResponseDto,
  })
  async listSprints(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_SPRINTS, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/sprints')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create sprint' })
  @ApiBody({ type: CreateSprintDto })
  @ApiResponse({ status: 201, description: 'Sprint created', type: ProjectSuccessResponseDto })
  async createSprint(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: CreateSprintDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_SPRINT, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/epics')
  @RequiresFeature(FeatureKey.PM_EPICS)
  @ApiOperation({ summary: 'List epics with roll-up counts and story points' })
  @ApiResponse({
    status: 200,
    description: 'Epic collection',
    type: ProjectPaginatedResponseDto,
  })
  async listEpics(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_EPICS, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/epics/:epicId')
  @RequiresFeature(FeatureKey.PM_EPICS)
  @ApiOperation({ summary: 'Get epic with roll-up (childCount, doneCount, storyPointsSum)' })
  async getEpic(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('epicId', new ParseUUIDPipe({ version: '4' })) epicId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_EPIC, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        epicId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/epics/:epicId/children')
  @RequiresFeature(FeatureKey.PM_EPICS)
  @ApiOperation({ summary: 'List issues under an epic' })
  async listEpicChildren(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('epicId', new ParseUUIDPipe({ version: '4' })) epicId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_EPIC_CHILDREN, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        epicId,
        page: page != null ? Number(page) : undefined,
        limit: limit != null ? Number(limit) : undefined,
        authRole: user.role,
      }),
    );
    return wrapResponse(
      (data as { data?: unknown }).data ?? data,
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req ?? {}),
    );
  }

  @Get(':id/labels')
  @ApiOperation({ summary: 'List project labels' })
  async listLabels(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_LABELS, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/labels')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create project label' })
  async createLabel(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: { name: string; color?: string | null },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_LABEL, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
        name: body.name,
        color: body.color,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/labels/:labelId')
  @ApiOperation({ summary: 'Update project label' })
  async updateLabel(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('labelId', new ParseUUIDPipe({ version: '4' })) labelId: string,
    @Body() body: { name?: string; color?: string | null },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_LABEL, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        labelId,
        authRole: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/labels/:labelId')
  @ApiOperation({ summary: 'Delete project label' })
  async deleteLabel(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('labelId', new ParseUUIDPipe({ version: '4' })) labelId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_LABEL, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        labelId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/reports/burndown')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'Sprint burndown chart (report-svc)' })
  async projectBurndown(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('sprintId') sprintId: string,
    @Query('metric') metric?: string,
    @Req() req?: { requestId?: string },
  ) {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PROJECT_BURNDOWN, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        sprintId,
        metric,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id/reports/velocity')
  @RequiresFeature(FeatureKey.PM_SCRUM)
  @ApiOperation({ summary: 'Velocity chart (report-svc)' })
  async projectVelocity(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('lastN') lastN?: string,
    @Req() req?: { requestId?: string },
  ) {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PROJECT_VELOCITY, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        lastN: lastN != null ? Number(lastN) : 5,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id/reports/cfd')
  @RequiresFeature(FeatureKey.CORE_PM)
  @ApiOperation({ summary: 'Cumulative flow diagram (report-svc)' })
  async projectCfd(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('daysBack') daysBack?: string,
    @Req() req?: { requestId?: string },
  ) {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PROJECT_CFD, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        daysBack: daysBack != null ? Number(daysBack) : 30,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id/reports/workload')
  @RequiresFeature(FeatureKey.CORE_PM)
  @ApiOperation({ summary: 'Project workload (report-svc)' })
  async projectWorkload(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req?: { requestId?: string },
  ) {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PROJECT_WORKLOAD, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id/views')
  @ApiOperation({ summary: 'List saved issue views (scoped by projectId in filter)' })
  async listProjectViews(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const rows = (await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_SAVED_VIEWS, {
        orgId: user.orgId,
        userId: user.userId,
        entityType: 'issue',
      }),
    )) as Array<{ filterJson?: Record<string, unknown> }>;
    const filtered = (rows ?? []).filter(
      (v) => String(v.filterJson?.projectId ?? '') === id,
    );
    return wrapResponse(filtered, undefined, this.reqId(req));
  }

  @Post(':id/views')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create saved issue view for project' })
  async createProjectView(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body()
    body: {
      name: string;
      filterJson?: Record<string, unknown>;
      isShared?: boolean;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.CREATE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        name: body.name,
        entityType: 'issue',
        filterJson: { ...(body.filterJson ?? {}), projectId: id },
        isShared: body.isShared ?? false,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/views/:viewId')
  @ApiOperation({ summary: 'Update saved issue view' })
  async updateProjectView(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('viewId', new ParseUUIDPipe({ version: '4' })) viewId: string,
    @Body()
    body: {
      name?: string;
      filterJson?: Record<string, unknown>;
      isShared?: boolean;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UPDATE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        viewId,
        name: body.name,
        isShared: body.isShared,
        filterJson: body.filterJson
          ? { ...body.filterJson, projectId: id }
          : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/views/:viewId')
  @ApiOperation({ summary: 'Delete saved issue view' })
  async deleteProjectView(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) _id: string,
    @Param('viewId', new ParseUUIDPipe({ version: '4' })) viewId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.DELETE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        viewId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/board')
  @ApiOperation({ summary: 'Get board config (JSON columns, WIP, swimlanes)' })
  @ApiResponse({ status: 200, description: 'Board config', type: ProjectSuccessResponseDto })
  async getBoard(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BOARD, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put(':id/board')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Update board config' })
  @ApiBody({ type: UpdateBoardDto })
  @ApiResponse({ status: 200, description: 'Board updated', type: ProjectSuccessResponseDto })
  async updateBoard(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: UpdateBoardDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_BOARD, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'List versions / releases' })
  @ApiResponse({
    status: 200,
    description: 'Version collection',
    type: ProjectPaginatedResponseDto,
  })
  async listVersions(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_VERSIONS, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/versions')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create version' })
  @ApiBody({ type: CreateVersionDto })
  @ApiResponse({ status: 201, description: 'Version created', type: ProjectSuccessResponseDto })
  async createVersion(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: CreateVersionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/versions/:versionId')
  @ApiOperation({ summary: 'Update version / release' })
  @ApiBody({ type: UpdateVersionDto })
  async updateVersion(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('versionId', new ParseUUIDPipe({ version: '4' })) versionId: string,
    @Body() body: UpdateVersionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        versionId,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/versions/:versionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete version' })
  async deleteVersion(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('versionId', new ParseUUIDPipe({ version: '4' })) versionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        versionId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/milestones')
  @ApiOperation({ summary: 'List project milestones' })
  async listMilestones(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_MILESTONES, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/milestones')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create milestone' })
  @ApiBody({ type: CreateMilestoneDto })
  async createMilestone(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: CreateMilestoneDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_MILESTONE, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/milestones/:milestoneId')
  @ApiOperation({ summary: 'Update milestone' })
  @ApiBody({ type: UpdateMilestoneDto })
  async updateMilestone(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('milestoneId', new ParseUUIDPipe({ version: '4' })) milestoneId: string,
    @Body() body: UpdateMilestoneDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_MILESTONE, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        milestoneId,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/milestones/:milestoneId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete milestone' })
  async deleteMilestone(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('milestoneId', new ParseUUIDPipe({ version: '4' })) milestoneId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_MILESTONE, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        milestoneId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/risks')
  @ApiOperation({ summary: 'List project risks' })
  async listRisks(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_RISKS, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/risks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create risk' })
  @ApiBody({ type: CreateRiskDto })
  async createRisk(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: CreateRiskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_RISK, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/risks/:riskId')
  @ApiOperation({ summary: 'Update risk' })
  @ApiBody({ type: UpdateRiskDto })
  async updateRisk(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('riskId', new ParseUUIDPipe({ version: '4' })) riskId: string,
    @Body() body: UpdateRiskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_RISK, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        riskId,
        ...body,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/risks/:riskId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete risk' })
  async deleteRisk(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('riskId', new ParseUUIDPipe({ version: '4' })) riskId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_RISK, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        riskId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/roadmap')
  @ApiOperation({ summary: 'Roadmap timeline (epics + versions + milestones)' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getRoadmap(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_ROADMAP, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        from,
        to,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/capacity')
  @ApiOperation({ summary: 'Sprint capacity vs committed story points' })
  @ApiQuery({ name: 'sprintId', required: false })
  async getCapacity(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('sprintId') sprintId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_CAPACITY, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        sprintId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/reports/health')
  @RequiresFeature(FeatureKey.CORE_PM)
  @ApiOperation({ summary: 'Project health score (report-svc)' })
  async projectHealth(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req?: { requestId?: string },
  ) {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.PROJECT_HEALTH, {
        userId: user.userId,
        orgId: user.orgId,
        projectId: id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req ?? {}));
  }

  @Get(':id/stats')
  @ApiOperation({
    summary:
      'Get professional project task stats (total, done, overdue, progress)',
  })
  @ApiResponse({
    status: 200,
    description: 'Project dashboard stats',
    type: ProjectStatsResponseDto,
  })
  async getStats(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_STATS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/overview')
  @ApiOperation({
    summary: 'Get complete professional overview data for project page',
  })
  @ApiResponse({
    status: 200,
    description: 'Overview payload with summary, details, and task statistics',
    type: ProjectOverviewResponseDto,
  })
  async getOverview(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    )) as {
      id: string;
      name: string;
      status?: string;
      startDate?: string | null;
      targetDate?: string | null;
      estimatedHours?: string | number | null;
      members?: unknown[];
      teams?: unknown[];
      stats?: {
        totalCount?: number;
        doneCount?: number;
        overdueCount?: number;
        progressPct?: number;
        completionPct?: number;
      } & Record<string, unknown>;
    };
    const membersCount = Array.isArray(data.members) ? data.members.length : 0;
    const managedTeams = Array.isArray(data.teams) ? data.teams.length : 0;
    const stats = data.stats ?? {};
    const progressPct = Number(stats.progressPct ?? stats.completionPct ?? 0);
    const estimatedRaw = data.estimatedHours;
    const estimatedHours =
      estimatedRaw === null || estimatedRaw === undefined
        ? null
        : Number(estimatedRaw);

    return wrapResponse(
      {
        id: data.id,
        name: data.name,
        summary: {
          members: membersCount,
          estimatedHours:
            estimatedHours !== null && Number.isFinite(estimatedHours)
              ? estimatedHours
              : null,
          progressPct,
        },
        details: {
          startDate: data.startDate ?? null,
          targetDate: data.targetDate ?? null,
          status: data.status ?? 'active',
        },
        taskStatistics: {
          total: Number(stats.totalCount ?? 0),
          done: Number(stats.doneCount ?? 0),
          overdue: Number(stats.overdueCount ?? 0),
          managedTeams,
        },
        stats,
      },
      undefined,
      this.reqId(req),
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get project by ID' })
  @ApiResponse({
    status: 200,
    description: 'Project details',
    type: ProjectSuccessResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Not found',
    type: ApiErrorEnvelopeDto,
  })
  async getById(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'List project members' })
  @ApiResponse({
    status: 200,
    description: 'Members list',
    type: ProjectPaginatedResponseDto,
  })
  async listMembers(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_MEMBERS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Update project' })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: ProjectSuccessResponseDto,
  })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/ownership')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Change project owner and manager' })
  @ApiBody({ type: UpdateProjectOwnershipDto })
  @ApiResponse({
    status: 200,
    description: 'Ownership updated',
    type: ProjectSuccessResponseDto,
  })
  async updateOwnership(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: UpdateProjectOwnershipDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        id,
        ownerUserId: body.ownerUserId,
        managerUserId: body.managerUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/archive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Archive project' })
  @ApiResponse({
    status: 200,
    description: 'Archived',
    type: ProjectSuccessResponseDto,
  })
  @AuditAction('project.archived', 'project')
  async archive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/unarchive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Unarchive project (set status active)' })
  @ApiResponse({
    status: 200,
    description: 'Unarchived',
    type: ProjectSuccessResponseDto,
  })
  async unarchive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        id,
        status: 'active',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Archive project (alias)' })
  @ApiResponse({
    status: 200,
    description: 'Archived',
    type: ProjectSuccessResponseDto,
  })
  async archiveAlias(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/kanban')
  @ApiOperation({ summary: 'Get Kanban board' })
  @ApiResponse({
    status: 200,
    description: 'Board with columns and tasks',
    type: ProjectSuccessResponseDto,
  })
  async getKanban(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_KANBAN, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/columns/reorder')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Reorder columns' })
  @ApiResponse({
    status: 200,
    description: 'Reordered',
    type: ProjectSuccessResponseDto,
  })
  async reorderColumns(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderColumnsDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.REORDER_COLUMNS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        columnIds: dto.columnIds,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/columns')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Add column' })
  @ApiResponse({
    status: 201,
    description: 'Created',
    type: ProjectSuccessResponseDto,
  })
  async addColumn(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: CreateColumnDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.ADD_COLUMN, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/columns/:columnId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Delete column' })
  @ApiResponse({
    status: 200,
    description: 'Deleted',
    type: ProjectSuccessResponseDto,
  })
  async deleteColumn(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('columnId') columnId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_COLUMN, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        columnId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/columns/:columnId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Update column' })
  @ApiResponse({
    status: 200,
    description: 'Updated',
    type: ProjectSuccessResponseDto,
  })
  async updateColumn(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('columnId') columnId: string,
    @Body() dto: UpdateColumnDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_COLUMN, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        columnId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Add project member',
    description:
      'Requires project capability members:manage (project admin/manager) or org_admin.',
  })
  @ApiResponse({
    status: 201,
    description: 'Added',
    type: ProjectSuccessResponseDto,
  })
  async addMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddMemberDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.ADD_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        memberUserId: dto.userId,
        role: dto.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/members/:memberUserId')
  @ApiOperation({
    summary: 'Remove project member',
    description:
      'Requires project capability members:manage (project admin/manager) or org_admin.',
  })
  @ApiResponse({
    status: 200,
    description: 'Removed',
    type: ProjectSuccessResponseDto,
  })
  async removeMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('memberUserId') memberUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.REMOVE_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        memberUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/teams/:teamId/members/:memberUserId/exclude')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary:
      'Exclude a team member from project auto-sync (future team sync will skip this user)',
  })
  @ApiResponse({
    status: 200,
    description: 'Excluded from team-to-project auto assignment',
    type: ProjectSuccessResponseDto,
  })
  async excludeTeamMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Param('memberUserId') memberUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.EXCLUDE_TEAM_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        teamId,
        memberUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/teams/:teamId/members/:memberUserId/exclude')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Remove team member project auto-sync exclusion' })
  @ApiResponse({
    status: 200,
    description: 'Exclusion removed',
    type: ProjectSuccessResponseDto,
  })
  async unexcludeTeamMember(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Param('memberUserId') memberUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UNEXCLUDE_TEAM_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        teamId,
        memberUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/teams/exclusions')
  @ApiOperation({
    summary: 'List team-member auto-sync exclusions for a project',
  })
  @ApiQuery({
    name: 'teamId',
    required: false,
    description: 'Optional team id to filter exclusions by team.',
  })
  @ApiResponse({
    status: 200,
    description: 'Exclusions for all teams or for a specific team',
    type: ProjectSuccessResponseDto,
  })
  async listTeamMemberExclusions(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Query('teamId') teamId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_TEAM_MEMBER_EXCLUSIONS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        teamId: teamId?.trim() || undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/fields')
  @ApiOperation({ summary: 'List custom field definitions for project' })
  async listFields(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    return this.listFieldsInternal(user, id, req);
  }

  /** Alias — portal may call field-definitions; canonical path is /fields */
  @Get(':id/field-definitions')
  @ApiOperation({ summary: 'Alias of GET …/fields' })
  async listFieldDefinitionsAlias(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    return this.listFieldsInternal(user, id, req);
  }

  private async listFieldsInternal(
    user: IAuthUser,
    id: string,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_FIELD_DEFINITIONS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/fields')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create custom field definition' })
  async createField(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    return this.createFieldInternal(user, id, body, req);
  }

  @Post(':id/field-definitions')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Alias of POST …/fields' })
  async createFieldDefinitionsAlias(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    return this.createFieldInternal(user, id, body, req);
  }

  private async createFieldInternal(
    user: IAuthUser,
    id: string,
    body: {
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_FIELD_DEFINITION, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/fields/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Update custom field definition' })
  async updateField(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Body()
    body: {
      label?: string;
      type?: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    return this.updateFieldInternal(user, id, fieldId, body, req);
  }

  @Patch(':id/field-definitions/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Alias of PATCH …/fields/:fieldId' })
  async updateFieldDefinitionsAlias(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Body()
    body: {
      label?: string;
      type?: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    return this.updateFieldInternal(user, id, fieldId, body, req);
  }

  private async updateFieldInternal(
    user: IAuthUser,
    id: string,
    fieldId: string,
    body: {
      label?: string;
      type?: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_FIELD_DEFINITION, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        fieldId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/fields/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Delete custom field definition' })
  async deleteField(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.deleteFieldInternal(user, id, fieldId, req);
  }

  @Delete(':id/field-definitions/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Alias of DELETE …/fields/:fieldId' })
  async deleteFieldDefinitionsAlias(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.deleteFieldInternal(user, id, fieldId, req);
  }

  private async deleteFieldInternal(
    user: IAuthUser,
    id: string,
    fieldId: string,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_FIELD_DEFINITION, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        fieldId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/automations')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create user-defined automation rule' })
  async createAutomation(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      name: string;
      triggerType: string;
      triggerConfig?: Record<string, unknown>;
      conditionType: string;
      conditionConfig?: Record<string, unknown>;
      actionType: string;
      actionConfig?: Record<string, unknown>;
      isActive?: boolean;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CREATE_AUTOMATION_RULE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/automations')
  @ApiOperation({ summary: 'List automation rules for a project' })
  async listAutomations(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_AUTOMATION_RULES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/automations/:ruleId')
  @ApiOperation({ summary: 'Toggle or update automation rule (isActive)' })
  async updateAutomation(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Body() body: { isActive: boolean },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.UPDATE_AUTOMATION_RULE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId: id,
        ruleId,
        isActive: body.isActive,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/automations/:ruleId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Delete automation rule' })
  async deleteAutomation(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.DELETE_AUTOMATION_RULE, {
        orgId: user.orgId,
        projectId: id,
        ruleId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

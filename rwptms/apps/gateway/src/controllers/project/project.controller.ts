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
import { type IPaginationMeta } from '@rwptms/shared';
import {
  CreateProjectDto,
  UpdateProjectDto,
  ListProjectsQueryDto,
  CreateColumnDto,
  UpdateColumnDto,
  ReorderColumnsDto,
  AddMemberDto,
} from './dto';

@ApiTags('Projects')
@ApiBearerAuth('access-token')
@Controller({ path: 'projects', version: '1' })
@UseGuards(JwtAuthGuard)
export class ProjectController {
  constructor(
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create project' })
  @ApiResponse({ status: 201, description: 'Created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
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

  @Get()
  @ApiOperation({ summary: 'List projects' })
  @ApiResponse({ status: 200, description: 'Paginated list' })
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
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Start sprint' })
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
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Complete sprint' })
  async completeSprint(
    @CurrentUser() user: IAuthUser,
    @Param('sprintId', new ParseUUIDPipe({ version: '4' })) sprintId: string,
    @Body()
    body: {
      velocity?: number;
      incompleteIssueStrategy?: 'backlog' | 'next_sprint' | 'keep';
      nextSprintId?: string | null;
    },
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

  @Get(':id/sprints')
  @ApiOperation({ summary: 'List sprints for project' })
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
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Create sprint' })
  async createSprint(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body()
    body: {
      name: string;
      goal?: string;
      startDate?: string;
      endDate?: string;
      capacity?: number;
    },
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
  @ApiOperation({ summary: 'List epics (placeholder until task-svc aggregates)' })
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

  @Get(':id/board')
  @ApiOperation({ summary: 'Get board config (JSON columns, WIP, swimlanes)' })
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
  async updateBoard(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body()
    body: {
      type?: string;
      columns?: Array<Record<string, unknown>>;
      swimlaneType?: string | null;
      wipLimits?: Record<string, unknown> | null;
    },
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
  async createVersion(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body()
    body: {
      name: string;
      description?: string;
      releaseDate?: string;
      status?: string;
    },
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

  @Get(':id')
  @ApiOperation({ summary: 'Get project by ID' })
  @ApiResponse({ status: 200, description: 'Project details' })
  @ApiResponse({ status: 404, description: 'Not found' })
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
  @ApiResponse({ status: 200, description: 'Members list' })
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
  @ApiResponse({ status: 200, description: 'Updated' })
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

  @Post(':id/archive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Archive project' })
  @ApiResponse({ status: 200, description: 'Archived' })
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
  @ApiResponse({ status: 200, description: 'Unarchived' })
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
  @ApiResponse({ status: 200, description: 'Archived' })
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
  @ApiResponse({ status: 200, description: 'Board with columns and tasks' })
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
  @ApiResponse({ status: 200, description: 'Reordered' })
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
  @ApiResponse({ status: 201, description: 'Created' })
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
  @ApiResponse({ status: 200, description: 'Deleted' })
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
  @ApiResponse({ status: 200, description: 'Updated' })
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
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Add project member' })
  @ApiResponse({ status: 201, description: 'Added' })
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
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({ summary: 'Remove project member' })
  @ApiResponse({ status: 200, description: 'Removed' })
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
}

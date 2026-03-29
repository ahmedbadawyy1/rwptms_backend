import { Controller, Inject, Logger } from '@nestjs/common';
import {
  EventPattern,
  MessagePattern,
  Payload,
  ClientProxy,
  RpcException,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ColumnService } from './services/column.service';
import { ProjectService } from './services/project.service';
import { KanbanColumn, Project, ProjectMember, ProjectTeam } from './entities';
import { ProjectStatus } from './constants/enums.js';

const PROJECT_PATTERNS = {
  CREATE: 'project.create',
  LIST: 'project.list',
  GET_BY_ID: 'project.get_by_id',
  LIST_MEMBERS: 'project.list_members',
  UPDATE: 'project.update',
  ARCHIVE: 'project.archive',
  GET_KANBAN: 'project.get_kanban',
  REORDER_COLUMNS: 'project.reorder_columns',
  ADD_COLUMN: 'project.add_column',
  UPDATE_COLUMN: 'project.update_column',
  DELETE_COLUMN: 'project.delete_column',
  ADD_MEMBER: 'project.add_member',
  REMOVE_MEMBER: 'project.remove_member',
} as const;

const ORG_ADMIN_ROLE = 'org_admin';
const SUPER_ADMIN_ROLE = 'super_admin';
const MANAGER_ROLE = 'manager';

@Controller()
export class ProjectSvcController {
  private readonly logger = new Logger(ProjectSvcController.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectMember)
    private readonly projectMemberRepo: Repository<ProjectMember>,
    @InjectRepository(ProjectTeam)
    private readonly projectTeamRepo: Repository<ProjectTeam>,
    @InjectRepository(KanbanColumn)
    private readonly columnRepo: Repository<KanbanColumn>,
    private readonly projectService: ProjectService,
    private readonly columnService: ColumnService,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private async isOwnerOrOrgAdmin(
    userId: string,
    role: string | undefined,
    projectId: string,
  ): Promise<boolean> {
    if (role === ORG_ADMIN_ROLE || role === SUPER_ADMIN_ROLE) {
      return true;
    }
    const ownerMember = await this.projectMemberRepo.findOne({
      where: { projectId, userId, role: 'owner' },
    });
    return !!ownerMember;
  }

  @MessagePattern(PROJECT_PATTERNS.CREATE)
  async createProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      name: string;
      description?: string;
      status?: string;
      startDate?: string;
      targetDate?: string;
      estimatedHours?: string | number;
      color?: string;
    },
  ) {
    const normalizedName = payload.name.trim();
    const duplicate = await this.projectRepo
      .createQueryBuilder('p')
      .where('p.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('LOWER(p.name) = LOWER(:name)', { name: normalizedName })
      .getOne();
    if (duplicate) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Project name already exists in this organization',
      });
    }

    const project = await this.projectRepo.save(
      this.projectRepo.create({
        organizationId: payload.orgId,
        name: normalizedName,
        description: payload.description ?? null,
        status: payload.status ?? 'active',
        ownerId: payload.userId,
        startDate: payload.startDate ?? null,
        targetDate: payload.targetDate ?? null,
        estimatedHours:
          payload.estimatedHours != null
            ? String(payload.estimatedHours)
            : null,
        color: payload.color ?? null,
      }),
    );

    const columns = await this.columnRepo.save([
      this.columnRepo.create({
        projectId: project.id,
        name: 'To Do',
        position: 1,
        color: '#6B7280',
      }),
      this.columnRepo.create({
        projectId: project.id,
        name: 'In Progress',
        position: 2,
        color: '#2563EB',
      }),
      this.columnRepo.create({
        projectId: project.id,
        name: 'Review',
        position: 3,
        color: '#F59E0B',
      }),
      this.columnRepo.create({
        projectId: project.id,
        name: 'Done',
        position: 4,
        color: '#10B981',
        isDoneCol: true,
      }),
    ]);

    await this.projectMemberRepo.save(
      this.projectMemberRepo.create({
        projectId: project.id,
        userId: payload.userId,
        role: 'owner',
      }),
    );

    return { ...project, columns };
  }

  @MessagePattern(PROJECT_PATTERNS.LIST)
  async listProjects(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      page?: number;
      limit?: number;
      status?: 'active' | 'archived';
      search?: string;
    },
  ) {
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const skip = (page - 1) * limit;

    // Support both userId and user_id (in case gateway/NATS sends snake_case)
    const requestUserId =
      payload.userId ??
      (payload as { user_id?: string }).user_id ??
      (payload as { sub?: string }).sub;

    // Every user sees projects they are a member of (any project role: owner, contributor, viewer).
    // Employee (and any non-admin role): only those projects. Org_admin / super_admin / manager: all org projects.
    const roleLower = (payload.role ?? '').toLowerCase();
    const seeAllOrg =
      roleLower === ORG_ADMIN_ROLE ||
      roleLower === SUPER_ADMIN_ROLE ||
      roleLower === MANAGER_ROLE;

    let qb = this.projectRepo.createQueryBuilder('p');

    if (!seeAllOrg) {
      if (!requestUserId) {
        this.logger.warn(
          'LIST_PROJECTS: no userId/user_id/sub in payload, returning empty',
        );
        return { data: [], meta: { total: 0, page, limit, totalPages: 0 } };
      }
      const memberRows = await this.projectMemberRepo.find({
        where: { userId: requestUserId },
        select: ['projectId'],
      });
      const projectIds = memberRows.map((m) => m.projectId);
      this.logger.log(
        `LIST_PROJECTS: userId=${requestUserId} role=${payload.role} memberCount=${memberRows.length} projectIds=${projectIds.join(',') || '(none)'}`,
      );
      if (projectIds.length === 0) {
        return {
          data: [],
          meta: { total: 0, page, limit, totalPages: 0 },
        };
      }
      // List only projects user is a member of (no orgId filter so JWT org doesn't hide them)
      qb = qb.where('p.id IN (:...projectIds)', { projectIds });
    } else {
      qb = qb.where('p.organization_id = :orgId', { orgId: payload.orgId });
    }

    if (payload.status === 'archived') {
      qb.andWhere('p.is_archived = true');
    } else if (payload.status === 'active') {
      qb.andWhere('p.is_archived = false');
    }

    if (payload.search && payload.search.trim()) {
      const term = `%${payload.search.trim().replace(/%/g, '\\%')}%`;
      qb.andWhere('(p.name ILIKE :term OR p.description ILIKE :term)', {
        term,
      });
    }

    qb.orderBy('p.created_at', 'DESC').skip(skip).take(limit);

    const [projects, total] = await qb.getManyAndCount();
    const withProgress = await Promise.all(
      projects.map(async (project) => ({
        ...project,
        progress: await this.projectService.computeProgress(
          project.id,
          this.taskClient,
        ),
      })),
    );

    return {
      data: withProgress,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  @MessagePattern(PROJECT_PATTERNS.GET_BY_ID)
  async getById(
    @Payload()
    payload: { userId: string; orgId?: string; id: string; authRole?: string },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.id,
      payload.orgId,
      payload.authRole,
    );

    const where: { id: string; organizationId?: string } = { id: payload.id };
    if (payload.orgId && payload.orgId.trim()) {
      where.organizationId = payload.orgId;
    }
    const project = await this.projectRepo.findOne({ where });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }

    const [members, teams, columns, progress] = await Promise.all([
      this.projectMemberRepo.find({ where: { projectId: project.id } }),
      this.projectTeamRepo.find({ where: { projectId: project.id } }),
      this.columnRepo.find({
        where: { projectId: project.id },
        order: { position: 'ASC' },
      }),
      this.projectService.computeProgress(project.id, this.taskClient),
    ]);

    return {
      ...project,
      members,
      teams,
      columns,
      stats: progress,
    };
  }

  @MessagePattern(PROJECT_PATTERNS.LIST_MEMBERS)
  async listMembers(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const where: { id: string; organizationId?: string } = {
      id: payload.projectId,
    };
    if (payload.orgId && payload.orgId.trim()) {
      where.organizationId = payload.orgId;
    }
    const project = await this.projectRepo.findOne({ where });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }
    return this.projectMemberRepo.find({
      where: { projectId: payload.projectId },
      order: { joinedAt: 'ASC' },
    });
  }

  @MessagePattern(PROJECT_PATTERNS.UPDATE)
  async updateProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      role?: string;
    } & Record<string, unknown>,
  ) {
    const allowed = await this.isOwnerOrOrgAdmin(
      payload.userId,
      payload.role,
      payload.id,
    );
    if (!allowed) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Insufficient permissions',
      });
    }

    const project = await this.projectRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }

    if (typeof payload.name === 'string' && payload.name.trim().length > 0) {
      const normalizedName = payload.name.trim();
      const duplicate = await this.projectRepo
        .createQueryBuilder('p')
        .where('p.organization_id = :orgId', { orgId: payload.orgId })
        .andWhere('LOWER(p.name) = LOWER(:name)', { name: normalizedName })
        .andWhere('p.id <> :id', { id: payload.id })
        .getOne();
      if (duplicate) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Project name already exists in this organization',
        });
      }
      payload.name = normalizedName;
    }

    const fields = [
      'name',
      'description',
      'status',
      'startDate',
      'targetDate',
      'completedAt',
      'estimatedHours',
      'color',
      'isArchived',
    ] as const;
    for (const f of fields) {
      const v = payload[f];
      if (v !== undefined) {
        Object.assign(project, { [f]: v });
      }
    }

    // Keep status and isArchived in sync
    if (
      payload.status === ProjectStatus.Archived ||
      payload.isArchived === true
    ) {
      project.status = ProjectStatus.Archived;
      project.isArchived = true;
    } else if (
      payload.status === ProjectStatus.Active ||
      payload.isArchived === false
    ) {
      project.status = ProjectStatus.Active;
      project.isArchived = false;
    } else if (payload.status === ProjectStatus.Completed) {
      project.status = ProjectStatus.Completed;
      // leave isArchived as-is
    } else if (project.isArchived) {
      project.status = ProjectStatus.Archived;
    }

    return this.projectRepo.save(project);
  }

  @MessagePattern(PROJECT_PATTERNS.ARCHIVE)
  async archiveProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      role?: string;
    },
  ) {
    const allowed = await this.isOwnerOrOrgAdmin(
      payload.userId,
      payload.role,
      payload.id,
    );
    if (!allowed) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Insufficient permissions',
      });
    }
    const project = await this.projectRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }
    project.isArchived = true;
    project.status = ProjectStatus.Archived;
    const saved = await this.projectRepo.save(project);
    this.eventClient.emit('project.archived', {
      projectId: project.id,
      orgId: payload.orgId,
      archivedBy: payload.userId,
    });
    return saved;
  }

  @MessagePattern(PROJECT_PATTERNS.GET_KANBAN)
  async getKanban(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    return this.projectService.getKanbanBoard(
      payload.projectId,
      this.taskClient,
      this.timeClient,
    );
  }

  @MessagePattern(PROJECT_PATTERNS.REORDER_COLUMNS)
  async reorderColumns(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      columnIds: string[];
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const columns = await this.columnService.reorderColumns(
      payload.projectId,
      payload.columnIds,
    );
    return { columns };
  }

  @MessagePattern(PROJECT_PATTERNS.ADD_COLUMN)
  async addColumn(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      color?: string;
      isDoneCol?: boolean;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const maxPositionRow = await this.columnRepo
      .createQueryBuilder('c')
      .select('MAX(c.position)', 'max')
      .where('c.project_id = :projectId', { projectId: payload.projectId })
      .getRawOne<{ max: string | null }>();
    const nextPosition = Number(maxPositionRow?.max ?? 0) + 1;

    return this.columnRepo.save(
      this.columnRepo.create({
        projectId: payload.projectId,
        name: payload.name,
        position: nextPosition,
        color: payload.color ?? '#94A3B8',
        isDoneCol: !!payload.isDoneCol,
      }),
    );
  }

  @MessagePattern(PROJECT_PATTERNS.UPDATE_COLUMN)
  async updateColumn(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      columnId: string;
      name?: string;
      color?: string;
      isDoneCol?: boolean;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const column = await this.columnRepo.findOne({
      where: { id: payload.columnId, projectId: payload.projectId },
    });
    if (!column) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Column not found',
      });
    }

    if (payload.name !== undefined) column.name = payload.name;
    if (payload.color !== undefined) column.color = payload.color;
    if (payload.isDoneCol !== undefined) column.isDoneCol = payload.isDoneCol;

    return this.columnRepo.save(column);
  }

  @MessagePattern(PROJECT_PATTERNS.DELETE_COLUMN)
  async deleteColumn(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      columnId: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const column = await this.columnRepo.findOne({
      where: { id: payload.columnId, projectId: payload.projectId },
    });
    if (!column) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Column not found',
      });
    }

    let taskCount = 0;
    try {
      const result = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.COUNT_BY_COLUMN, {
          columnId: payload.columnId,
        }),
      );
      taskCount = Number(result?.count ?? 0);
    } catch {
      taskCount = 0;
    }
    if (taskCount > 0) {
      throw new RpcException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Column has tasks',
      });
    }

    await this.columnRepo.remove(column);
    return { success: true };
  }

  @MessagePattern(PROJECT_PATTERNS.ADD_MEMBER)
  async addMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      memberUserId: string;
      role?: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const existing = await this.projectMemberRepo.findOne({
      where: { projectId: payload.projectId, userId: payload.memberUserId },
    });
    if (existing) {
      return existing;
    }
    return this.projectMemberRepo.save(
      this.projectMemberRepo.create({
        projectId: payload.projectId,
        userId: payload.memberUserId,
        role: payload.role ?? 'contributor',
      }),
    );
  }

  @MessagePattern(PROJECT_PATTERNS.REMOVE_MEMBER)
  async removeMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      memberUserId: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    await this.projectMemberRepo.delete({
      projectId: payload.projectId,
      userId: payload.memberUserId,
    });
    return { success: true };
  }

  @EventPattern('team.member_added')
  async syncTeamMembership(
    @Payload() payload: { teamId: string; userId: string; orgId: string },
  ) {
    const projectTeams = await this.projectTeamRepo
      .createQueryBuilder('pt')
      .innerJoin(Project, 'p', 'p.id = pt.project_id')
      .where('pt.team_id = :teamId', { teamId: payload.teamId })
      .andWhere('p.organization_id = :orgId', { orgId: payload.orgId })
      .getMany();

    for (const pt of projectTeams) {
      const exists = await this.projectMemberRepo.findOne({
        where: { projectId: pt.projectId, userId: payload.userId },
      });
      if (!exists) {
        await this.projectMemberRepo.save(
          this.projectMemberRepo.create({
            projectId: pt.projectId,
            userId: payload.userId,
            role: 'contributor',
          }),
        );
      }
    }
  }
}

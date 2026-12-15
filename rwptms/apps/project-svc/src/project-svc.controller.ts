import { Controller, Inject, Logger } from '@nestjs/common';
import { EventPattern } from '@nestjs/microservices/decorators/event-pattern.decorator';
import { ClientProxy } from '@nestjs/microservices/client/client-proxy';
import { MessagePattern } from '@nestjs/microservices/decorators/message-pattern.decorator';
import { Payload } from '@nestjs/microservices/decorators/payload.decorator';
import { RpcException } from '@nestjs/microservices/exceptions/rpc-exception';
import { firstValueFrom } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm/dist/common/typeorm.decorators';
import { Repository, In } from 'typeorm';
import type {
  ProjectCapability,
  ProjectCapabilityResource,
  WorkflowConfigV2,
  WorkflowStatusCategory,
} from '@rwptms/shared';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { ColumnService } from './services/column.service';
import { ProjectService } from './services/project.service';
import { AutomationSeedService } from './services/automation-seed.service';
import { AutomationService } from './services/automation.service';
import {
  KanbanColumn,
  Project,
  ProjectBoard,
  ProjectKeySequence,
  ProjectMember,
  ProjectTeam,
  ProjectTeamMemberExclusion,
  ProjectVersion,
  Sprint,
  SprintSnapshot,
  Workflow,
  ProjectMilestone,
  ProjectRisk,
} from './entities';
import { ProjectTemplate } from './entities/project-template.entity';
import { ProjectLabel } from './entities/project-label.entity';
import { ProjectStatus, SprintStatus } from './constants/enums';
import { deriveKeyFromName } from './utils/derive-project-key';
import { ProjectPermissionService } from './services/project-permission.service';
import {
  assertValidWorkflowConfigV2,
  assertValidWorkflowConfig,
  DEFAULT_WORKFLOW_CONFIG_V1,
} from './workflow/default-workflow';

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
    @InjectRepository(ProjectTeamMemberExclusion)
    private readonly projectTeamMemberExclusionRepo: Repository<ProjectTeamMemberExclusion>,
    @InjectRepository(KanbanColumn)
    private readonly columnRepo: Repository<KanbanColumn>,
    @InjectRepository(ProjectBoard)
    private readonly boardRepo: Repository<ProjectBoard>,
    @InjectRepository(Sprint)
    private readonly sprintRepo: Repository<Sprint>,
    @InjectRepository(SprintSnapshot)
    private readonly sprintSnapshotRepo: Repository<SprintSnapshot>,
    @InjectRepository(Workflow)
    private readonly workflowRepo: Repository<Workflow>,
    @InjectRepository(ProjectVersion)
    private readonly versionRepo: Repository<ProjectVersion>,
    @InjectRepository(ProjectKeySequence)
    private readonly keySeqRepo: Repository<ProjectKeySequence>,
    @InjectRepository(ProjectTemplate)
    private readonly templateRepo: Repository<ProjectTemplate>,
    @InjectRepository(ProjectLabel)
    private readonly labelRepo: Repository<ProjectLabel>,
    @InjectRepository(ProjectMilestone)
    private readonly milestoneRepo: Repository<ProjectMilestone>,
    @InjectRepository(ProjectRisk)
    private readonly riskRepo: Repository<ProjectRisk>,
    private readonly projectService: ProjectService,
    private readonly columnService: ColumnService,
    private readonly automationSeed: AutomationSeedService,
    private readonly automationService: AutomationService,
    private readonly projectPermission: ProjectPermissionService,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
  ) {}

  private defaultWorkflowV2(): WorkflowConfigV2 {
    const statusCategory = (key: string): WorkflowStatusCategory => {
      if (key === 'done') return 'DONE';
      if (key === 'in_progress' || key === 'review') return 'IN_PROGRESS';
      return 'TODO';
    };
    const statuses = Object.keys(DEFAULT_WORKFLOW_CONFIG_V1.transitions).map(
      (key, idx) => ({
        id: `wf_${key}`,
        key,
        name: key
          .split('_')
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
          .join(' '),
        category: statusCategory(key),
        position: idx + 1,
        isInitial: key === 'backlog' || key === 'todo',
      }),
    );
    const transitions = Object.entries(DEFAULT_WORKFLOW_CONFIG_V1.transitions).flatMap(
      ([from, targets], idx) =>
        targets.map((to, tIdx) => ({
          id: `wft_${idx}_${tIdx}`,
          fromStatusId: `wf_${from}`,
          toStatusId: `wf_${to}`,
          allowedRoles: ['developer', 'manager', 'admin', 'org_admin', 'super_admin'],
        })),
    );
    return { version: 2, statuses, transitions };
  }

  private async getDefaultBoard(projectId: string): Promise<ProjectBoard | null> {
    return (
      (await this.boardRepo.findOne({ where: { projectId, isDefault: true } })) ??
      (await this.boardRepo.findOne({ where: { projectId }, order: { id: 'ASC' } }))
    );
  }

  private assertUniqueStatusMapping(
    columns: Array<{ id?: string; mappedStatusIds?: string[] }>,
  ): void {
    const seen = new Map<string, string>();
    for (const c of columns) {
      for (const sid of c.mappedStatusIds ?? []) {
        const colId = c.id ?? 'new';
        const prev = seen.get(sid);
        if (prev && prev !== colId) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: `Status ${sid} is mapped to multiple columns in this board`,
          });
        }
        seen.set(sid, colId);
      }
    }
  }

  private async isProjectAdminOrOrgAdmin(
    userId: string,
    orgRole: string | undefined,
    projectId: string,
  ): Promise<boolean> {
    if (orgRole === ORG_ADMIN_ROLE || orgRole === SUPER_ADMIN_ROLE) {
      return true;
    }
    if (orgRole === MANAGER_ROLE) {
      return true;
    }
    const m = await this.projectMemberRepo.findOne({
      where: { projectId, userId },
    });
    if (!m) return false;
    const r = (m.role ?? '').toLowerCase();
    return r === 'admin' || r === 'owner' || r === 'manager';
  }

  private async ensureUniqueProjectKey(candidate: string): Promise<string> {
    const base = candidate.slice(0, 10).toUpperCase() || 'PRJ';
    for (let i = 0; i < 500; i++) {
      const key =
        i === 0
          ? base
          : `${base.slice(0, Math.max(1, 10 - String(i).length))}${i}`.slice(
              0,
              10,
            );
      const exists = await this.projectRepo.findOne({ where: { key } });
      if (!exists) return key;
    }
    return `P${Date.now().toString(36)}`.toUpperCase().slice(0, 10);
  }

  private async ensureProjectMember(
    projectId: string,
    userId: string,
    role: 'admin' | 'manager' | 'developer' = 'developer',
  ): Promise<void> {
    const existing = await this.projectMemberRepo.findOne({
      where: { projectId, userId },
    });
    if (!existing) {
      await this.projectMemberRepo.save(
        this.projectMemberRepo.create({ projectId, userId, role }),
      );
      return;
    }
    if (existing.role !== role) {
      existing.role = role;
      await this.projectMemberRepo.save(existing);
    }
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE)
  async createProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      name: string;
      description?: string;
      startDate?: string;
      targetDate?: string;
      estimatedHours?: number;
      memberUserIds?: string[];
      excludedMemberUserIds?: string[];
      managerUserId?: string;
      key?: string;
      type?: string;
      leadId?: string;
      iconUrl?: string;
      isPrivate?: boolean;
      color?: string;
      teamIds?: string[];
    },
  ) {
    if (this.billingClient) {
      try {
        const quota = await firstValueFrom(
          this.billingClient.send(NATS_PATTERNS.BILLING.CHECK_QUOTA, {
            orgId: payload.orgId,
            metric: 'projects',
            delta: 1,
          }),
        );
        if (quota?.allowed === false) {
          throw new RpcException({
            code: quota.code ?? 'PROJECT_LIMIT_REACHED',
            message: 'Project limit reached for your plan',
          });
        }
      } catch (err) {
        if (err instanceof RpcException) throw err;
      }
    }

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

    const keyBase = (payload.key?.trim() || deriveKeyFromName(normalizedName)).toUpperCase();
    const key = await this.ensureUniqueProjectKey(keyBase);

    const project = await this.projectRepo.save(
      this.projectRepo.create({
        organizationId: payload.orgId,
        name: normalizedName.slice(0, 150),
        key,
        description: payload.description ?? null,
        startDate: payload.startDate ?? null,
        targetDate: payload.targetDate ?? null,
        estimatedHours:
          payload.estimatedHours !== undefined
            ? String(payload.estimatedHours)
            : null,
        leadId: payload.managerUserId ?? payload.leadId ?? null,
        type: payload.type?.trim() || 'scrum',
        iconUrl: payload.iconUrl ?? null,
        color: payload.color ?? '#6366F1',
        isPrivate: payload.isPrivate ?? false,
        status: ProjectStatus.Active,
        createdBy: payload.userId,
      }),
    );

    await this.keySeqRepo.save(
      this.keySeqRepo.create({
        projectId: project.id,
        lastIssueNumber: 0,
      }),
    );

    const workflow = await this.workflowRepo.save(
      this.workflowRepo.create({
        projectId: project.id,
        name: 'Default Workflow',
        isDefault: true,
        configV2: this.defaultWorkflowV2(),
      }),
    );

    const board = await this.boardRepo.save(
      this.boardRepo.create({
        projectId: project.id,
        name: 'Default Board',
        isDefault: true,
        workflowId: workflow.id,
        type: project.type,
        columns: [],
        swimlaneType: null,
        wipLimits: null,
        boardFilter: null,
      }),
    );

    const columns = await this.columnRepo.save([
      this.columnRepo.create({
        projectId: project.id,
        boardId: board.id,
        name: 'To Do',
        position: 1,
        color: '#6B7280',
        mappedStatusIds: ['wf_todo', 'wf_backlog'],
      }),
      this.columnRepo.create({
        projectId: project.id,
        boardId: board.id,
        name: 'In Progress',
        position: 2,
        color: '#2563EB',
        mappedStatusIds: ['wf_in_progress'],
      }),
      this.columnRepo.create({
        projectId: project.id,
        boardId: board.id,
        name: 'Review',
        position: 3,
        color: '#F59E0B',
        mappedStatusIds: ['wf_review'],
      }),
      this.columnRepo.create({
        projectId: project.id,
        boardId: board.id,
        name: 'Done',
        position: 4,
        color: '#10B981',
        isDoneCol: true,
        mappedStatusIds: ['wf_done'],
      }),
    ]);
    board.columns = columns.map((c) => ({
      id: c.id,
      name: c.name,
      position: c.position,
      color: c.color,
      isDoneCol: c.isDoneCol,
      mappedStatusIds: c.mappedStatusIds,
    }));
    await this.boardRepo.save(board);

    await this.ensureProjectMember(project.id, payload.userId, 'admin');
    if (payload.managerUserId) {
      await this.ensureProjectMember(project.id, payload.managerUserId, 'manager');
    }
    if (Array.isArray(payload.memberUserIds)) {
      for (const memberUserId of payload.memberUserIds) {
        if (memberUserId && memberUserId !== payload.userId) {
          await this.ensureProjectMember(project.id, memberUserId, 'developer');
        }
      }
    }

    if (payload.teamIds?.length) {
      for (const teamId of payload.teamIds) {
        await this.projectTeamRepo.save(
          this.projectTeamRepo.create({ projectId: project.id, teamId }),
        );
      }
    }
    if (
      Array.isArray(payload.teamIds) &&
      payload.teamIds.length > 0 &&
      Array.isArray(payload.excludedMemberUserIds) &&
      payload.excludedMemberUserIds.length > 0
    ) {
      const uniqueTeamIds = [...new Set(payload.teamIds.map((id) => String(id)))];
      const uniqueExcluded = [
        ...new Set(payload.excludedMemberUserIds.map((id) => String(id))),
      ];
      for (const teamId of uniqueTeamIds) {
        for (const memberUserId of uniqueExcluded) {
          await this.projectTeamMemberExclusionRepo
            .save(
              this.projectTeamMemberExclusionRepo.create({
                projectId: project.id,
                teamId,
                userId: memberUserId,
              }),
            )
            .catch(() => undefined);
        }
      }
    }

    await this.automationSeed.seedTemplatesForProject(project.id);

    this.eventClient.emit('project.updated', {
      projectId: project.id,
      orgId: project.organizationId,
      name: project.name,
    });

    return { ...project, columns };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.COUNT_BY_ORG)
  async countByOrg(@Payload() payload: { orgId: string }) {
    const count = await this.projectRepo.count({
      where: { organizationId: payload.orgId, status: ProjectStatus.Active },
    });
    return { count };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST)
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
      qb.andWhere("p.status = 'archived'");
    } else if (payload.status === 'active') {
      qb.andWhere("p.status <> 'archived'");
    }

    if (payload.search && payload.search.trim()) {
      const term = `%${payload.search.trim().replace(/%/g, '\\%')}%`;
      qb.andWhere('(p.name ILIKE :term OR p.description ILIKE :term)', {
        term,
      });
    }

    const summaryQb = qb.clone();
    const allScopedProjects = await summaryQb.select(['p.id', 'p.status']).getMany();
    const scopedProjectIds = allScopedProjects.map((project) => project.id);
    const activeProjects = allScopedProjects.filter(
      (project) => String(project.status ?? '').toLowerCase() !== 'archived',
    ).length;
    let overdueTasks = 0;
    if (scopedProjectIds.length > 0) {
      try {
        const overdue = await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.COUNT_OVERDUE_BY_PROJECT_IDS, {
            orgId: payload.orgId,
            projectIds: scopedProjectIds,
          }),
        );
        overdueTasks = Number(
          (overdue as { overdueCount?: number }).overdueCount ?? 0,
        );
      } catch {
        overdueTasks = 0;
      }
    }

    qb.orderBy('p.created_at', 'DESC').skip(skip).take(limit);

    const [projects, total] = await qb.getManyAndCount();
    const projectIds = projects.map((project) => project.id);

    const memberCountByProject = new Map<string, number>();
    if (projectIds.length > 0) {
      const memberCounts = await this.projectMemberRepo
        .createQueryBuilder('pm')
        .select('pm.project_id', 'projectId')
        .addSelect('COUNT(*)', 'memberCount')
        .where('pm.project_id IN (:...projectIds)', { projectIds })
        .groupBy('pm.project_id')
        .getRawMany<{ projectId: string; memberCount: string }>();

      for (const row of memberCounts) {
        memberCountByProject.set(row.projectId, parseInt(row.memberCount, 10) || 0);
      }
    }

    const withProgress = await Promise.all(
      projects.map(async (project) => ({
        ...project,
        memberCount: memberCountByProject.get(project.id) ?? 0,
        progress: await this.projectService.computeProgress(
          project.id,
          payload.orgId,
          this.taskClient,
        ),
      })),
    );

    const totalMembersOnPage = withProgress.reduce(
      (sum, project) => sum + (project.memberCount ?? 0),
      0,
    );
    const avgTeamSize =
      withProgress.length > 0
        ? Number((totalMembersOnPage / withProgress.length).toFixed(2))
        : 0;

    return {
      data: withProgress,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        avgTeamSize,
        activeProjects,
        overdueTasks,
      },
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.RESOLVE_NAMES)
  async resolveNames(
    @Payload()
    payload: { userId: string; orgId: string; projectIds: string[] },
  ) {
    const orgId = payload.orgId?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const ids = [...new Set((payload.projectIds ?? []).filter((id) => !!id?.trim()))];
    if (ids.length === 0) {
      return {};
    }
    const rows = await this.projectRepo.find({
      where: { organizationId: orgId, id: In(ids) },
      select: ['id', 'name', 'status'],
    });
    const out: Record<string, { id: string; name: string; status: string }> = {};
    for (const r of rows) {
      out[r.id] = { id: r.id, name: r.name, status: r.status };
    }
    return out;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_BY_ID)
  async getById(
    @Payload()
    payload: { userId: string; orgId: string; id: string; authRole?: string },
  ) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'organizationId is required',
      });
    }
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.id,
      payload.orgId,
      payload.authRole,
    );

    const project = await this.projectRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }

    const [members, teams, columns, board, progress] = await Promise.all([
      this.projectMemberRepo.find({ where: { projectId: project.id } }),
      this.projectTeamRepo.find({ where: { projectId: project.id } }),
      this.columnRepo.find({
        where: { projectId: project.id },
        order: { position: 'ASC' },
      }),
      this.boardRepo.findOne({ where: { projectId: project.id } }),
      this.projectService.computeProgress(project.id, payload.orgId, this.taskClient),
    ]);

    return {
      ...project,
      members,
      teams,
      columns,
      board,
      stats: progress,
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_STATS)
  async getProjectStats(
    @Payload()
    payload: { userId: string; orgId: string; projectId: string; authRole?: string },
  ) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'organizationId is required',
      });
    }
    const role = (payload.authRole ?? '').toLowerCase();
    const isOrgWideRole = role === 'org_admin' || role === 'super_admin';
    if (isOrgWideRole) {
      await this.projectService.assertViewAccess(
        payload.userId,
        payload.projectId,
        payload.orgId,
        payload.authRole,
      );
    } else {
      // Managers/employees must be explicit members for this endpoint.
      await this.projectService.assertMembership(
        payload.userId,
        payload.projectId,
        payload.orgId,
      );
    }

    const where: { id: string; organizationId: string } = {
      id: payload.projectId,
      organizationId: payload.orgId,
    };

    const project = await this.projectRepo.findOne({ where });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }

    return this.projectService.computeProgress(
      payload.projectId,
      payload.orgId,
      this.taskClient,
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_MEMBERS)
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

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE)
  async updateProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      role?: string;
    } & Record<string, unknown>,
  ) {
    const allowed = await this.isProjectAdminOrOrgAdmin(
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
      project.name = normalizedName.slice(0, 150);
    }

    if (payload.description !== undefined) {
      project.description =
        typeof payload.description === 'string' ? payload.description : null;
    }
    if (payload.startDate !== undefined) {
      project.startDate =
        typeof payload.startDate === 'string' ? payload.startDate : null;
    }
    if (payload.targetDate !== undefined) {
      project.targetDate =
        typeof payload.targetDate === 'string' ? payload.targetDate : null;
    }
    if (payload.estimatedHours !== undefined) {
      project.estimatedHours =
        typeof payload.estimatedHours === 'number' &&
        Number.isFinite(payload.estimatedHours)
          ? String(payload.estimatedHours)
          : null;
    }
    if (payload.managerUserId !== undefined) {
      project.leadId =
        typeof payload.managerUserId === 'string' ? payload.managerUserId : null;
    }
    if (
      payload.ownerUserId !== undefined &&
      typeof payload.ownerUserId === 'string' &&
      payload.ownerUserId.trim().length > 0
    ) {
      project.createdBy = payload.ownerUserId;
    }
    if (payload.color !== undefined && typeof payload.color === 'string') {
      project.color = payload.color;
    }
    if (payload.type !== undefined && typeof payload.type === 'string') {
      project.type = payload.type;
    }
    if (payload.leadId !== undefined) {
      project.leadId = typeof payload.leadId === 'string' ? payload.leadId : null;
    }
    if (payload.iconUrl !== undefined) {
      project.iconUrl = typeof payload.iconUrl === 'string' ? payload.iconUrl : null;
    }
    if (payload.isPrivate !== undefined) {
      project.isPrivate = !!payload.isPrivate;
    }
    if (payload.status === ProjectStatus.Archived || payload.isArchived === true) {
      project.status = ProjectStatus.Archived;
    } else if (
      payload.status === ProjectStatus.Active ||
      payload.isArchived === false
    ) {
      project.status = ProjectStatus.Active;
    } else if (typeof payload.status === 'string') {
      project.status = payload.status;
    }

    if (payload.workflowConfig !== undefined) {
      const parsed = assertValidWorkflowConfig(payload.workflowConfig);
      project.workflowConfig = parsed;
    }

    const saved = await this.projectRepo.save(project);

    if (payload.teamIds !== undefined && Array.isArray(payload.teamIds)) {
      const uniqueTeamIds = [...new Set(payload.teamIds.map((id) => String(id)))];
      await this.projectTeamRepo.delete({ projectId: saved.id });
      await this.projectTeamMemberExclusionRepo.delete({ projectId: saved.id });
      if (uniqueTeamIds.length > 0) {
        await this.projectTeamRepo.save(
          uniqueTeamIds.map((teamId) =>
            this.projectTeamRepo.create({ projectId: saved.id, teamId }),
          ),
        );
      }
      if (
        Array.isArray(payload.excludedMemberUserIds) &&
        payload.excludedMemberUserIds.length > 0
      ) {
        const uniqueExcluded = [
          ...new Set(payload.excludedMemberUserIds.map((id) => String(id))),
        ];
        for (const teamId of uniqueTeamIds) {
          for (const memberUserId of uniqueExcluded) {
            await this.projectTeamMemberExclusionRepo
              .save(
                this.projectTeamMemberExclusionRepo.create({
                  projectId: saved.id,
                  teamId,
                  userId: memberUserId,
                }),
              )
              .catch(() => undefined);
          }
        }
      }
    }

    if (payload.ownerUserId && typeof payload.ownerUserId === 'string') {
      await this.ensureProjectMember(saved.id, payload.ownerUserId, 'admin');
    }
    if (payload.managerUserId && typeof payload.managerUserId === 'string') {
      await this.ensureProjectMember(saved.id, payload.managerUserId, 'manager');
    }
    if (Array.isArray(payload.memberUserIds)) {
      const users = [...new Set(payload.memberUserIds.map((id) => String(id)))];
      for (const memberUserId of users) {
        if (memberUserId) {
          await this.ensureProjectMember(saved.id, memberUserId, 'developer');
        }
      }
    }

    const board = await this.boardRepo.findOne({
      where: { projectId: saved.id },
    });
    if (board && payload.type !== undefined) {
      board.type = saved.type;
      await this.boardRepo.save(board);
    }

    this.eventClient.emit('project.updated', {
      projectId: saved.id,
      orgId: saved.organizationId,
      name: saved.name,
    });

    return saved;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.ARCHIVE)
  async archiveProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      role?: string;
    },
  ) {
    const allowed = await this.isProjectAdminOrOrgAdmin(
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
    project.status = ProjectStatus.Archived;
    const saved = await this.projectRepo.save(project);
    this.eventClient.emit('project.archived', {
      projectId: project.id,
      orgId: payload.orgId,
      archivedBy: payload.userId,
    });
    return saved;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_KANBAN)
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
    const board = await this.getDefaultBoard(payload.projectId);
    return this.projectService.getKanbanBoard(
      payload.projectId,
      payload.orgId,
      board?.id ?? null,
      board?.boardFilter ?? null,
      this.taskClient,
      this.timeClient,
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.REORDER_COLUMNS)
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
    const board = await this.getDefaultBoard(payload.projectId);
    const columns = await this.columnService.reorderColumns(
      payload.projectId,
      board?.id ?? null,
      payload.columnIds,
    );
    return { columns };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.ADD_COLUMN)
  async addColumn(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      color?: string;
      isDoneCol?: boolean;
      mappedStatusIds?: string[];
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const board = await this.getDefaultBoard(payload.projectId);
    const maxPositionRow = await this.columnRepo
      .createQueryBuilder('c')
      .select('MAX(c.position)', 'max')
      .where('c.project_id = :projectId', { projectId: payload.projectId })
      .getRawOne<{ max: string | null }>();
    const nextPosition = Number(maxPositionRow?.max ?? 0) + 1;

    const created = await this.columnRepo.save(
      this.columnRepo.create({
        projectId: payload.projectId,
        boardId: board?.id ?? null,
        name: payload.name,
        position: nextPosition,
        color: payload.color ?? '#94A3B8',
        isDoneCol: !!payload.isDoneCol,
        mappedStatusIds: payload.mappedStatusIds ?? [],
      }),
    );
    const columns = await this.columnRepo.find({
      where: board?.id
        ? { projectId: payload.projectId, boardId: board.id }
        : { projectId: payload.projectId },
      order: { position: 'ASC' },
    });
    this.assertUniqueStatusMapping(
      columns.map((c) => ({ id: c.id, mappedStatusIds: c.mappedStatusIds })),
    );
    return created;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_COLUMN)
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
      mappedStatusIds?: string[];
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
    if (payload.mappedStatusIds !== undefined) {
      column.mappedStatusIds = payload.mappedStatusIds;
    }
    const saved = await this.columnRepo.save(column);
    const columns = await this.columnRepo.find({
      where: saved.boardId
        ? { projectId: payload.projectId, boardId: saved.boardId }
        : { projectId: payload.projectId },
      order: { position: 'ASC' },
    });
    this.assertUniqueStatusMapping(
      columns.map((c) => ({ id: c.id, mappedStatusIds: c.mappedStatusIds })),
    );
    return saved;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_COLUMN)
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
          projectId: payload.projectId,
          userId: payload.userId,
          orgId: payload.orgId,
          authRole: payload.authRole,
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

  @MessagePattern(NATS_PATTERNS.PROJECT.ADD_MEMBER)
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
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'members:manage',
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
        role: payload.role ?? 'developer',
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.REMOVE_MEMBER)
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
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'members:manage',
    );
    await this.projectMemberRepo.delete({
      projectId: payload.projectId,
      userId: payload.memberUserId,
    });
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.EXCLUDE_TEAM_MEMBER)
  async excludeTeamMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      teamId: string;
      memberUserId: string;
      authRole?: string;
    },
  ) {
    const allowed = await this.isProjectAdminOrOrgAdmin(
      payload.userId,
      payload.authRole,
      payload.projectId,
    );
    if (!allowed) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Insufficient permissions',
      });
    }
    const exists = await this.projectTeamRepo.findOne({
      where: { projectId: payload.projectId, teamId: payload.teamId },
    });
    if (!exists) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Team is not assigned to this project',
      });
    }

    const exclusion = this.projectTeamMemberExclusionRepo.create({
      projectId: payload.projectId,
      teamId: payload.teamId,
      userId: payload.memberUserId,
    });
    await this.projectTeamMemberExclusionRepo
      .save(exclusion)
      .catch(async () =>
        this.projectTeamMemberExclusionRepo.findOne({
          where: {
            projectId: payload.projectId,
            teamId: payload.teamId,
            userId: payload.memberUserId,
          },
        }),
      );

    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UNEXCLUDE_TEAM_MEMBER)
  async unexcludeTeamMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      teamId: string;
      memberUserId: string;
      authRole?: string;
    },
  ) {
    const allowed = await this.isProjectAdminOrOrgAdmin(
      payload.userId,
      payload.authRole,
      payload.projectId,
    );
    if (!allowed) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Insufficient permissions',
      });
    }

    await this.projectTeamMemberExclusionRepo.delete({
      projectId: payload.projectId,
      teamId: payload.teamId,
      userId: payload.memberUserId,
    });

    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_TEAM_MEMBER_EXCLUSIONS)
  async listTeamMemberExclusions(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      teamId?: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const where: {
      projectId: string;
      teamId?: string;
    } = { projectId: payload.projectId };
    if (payload.teamId && payload.teamId.trim()) {
      where.teamId = payload.teamId;
    }
    const exclusions = await this.projectTeamMemberExclusionRepo.find({
      where,
      order: { createdAt: 'DESC' },
    });
    return {
      projectId: payload.projectId,
      teamId: payload.teamId ?? null,
      exclusions: exclusions.map((row) => ({
        id: row.id,
        teamId: row.teamId,
        userId: row.userId,
        createdAt: row.createdAt,
      })),
    };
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
      const isExcluded = await this.projectTeamMemberExclusionRepo.findOne({
        where: {
          projectId: pt.projectId,
          teamId: payload.teamId,
          userId: payload.userId,
        },
      });
      if (isExcluded) continue;
      const exists = await this.projectMemberRepo.findOne({
        where: { projectId: pt.projectId, userId: payload.userId },
      });
      if (!exists) {
        await this.projectMemberRepo.save(
          this.projectMemberRepo.create({
            projectId: pt.projectId,
            userId: payload.userId,
            role: 'developer',
          }),
        );
      }
    }
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_SPRINTS)
  async listSprints(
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
    return this.sprintRepo.find({
      where: { projectId: payload.projectId, isArchived: false },
      order: { createdAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_SPRINT)
  async createSprint(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      goal?: string;
      startDate?: string;
      endDate?: string;
      capacity?: number;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const sprint = await this.sprintRepo.save(
      this.sprintRepo.create({
        projectId: payload.projectId,
        name: payload.name,
        goal: payload.goal ?? null,
        status: SprintStatus.Created,
        startDate: payload.startDate ?? null,
        endDate: payload.endDate ?? null,
        capacity: payload.capacity ?? null,
        createdBy: payload.userId,
      }),
    );
    return sprint;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.START_SPRINT)
  async startSprint(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      sprintId: string;
      authRole?: string;
    },
  ) {
    const sprint = await this.sprintRepo.findOne({
      where: { id: payload.sprintId },
    });
    if (!sprint) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Sprint not found' });
    }
    if (sprint.status === SprintStatus.Completed) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Cannot start a completed sprint',
      });
    }
    if (sprint.status === SprintStatus.Active) {
      return sprint;
    }
    const project = await this.projectRepo.findOne({
      where: { id: sprint.projectId, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });
    }
    await this.projectService.assertViewAccess(
      payload.userId,
      sprint.projectId,
      payload.orgId,
      payload.authRole,
    );
    sprint.status = SprintStatus.Active;
    sprint.startedAt = new Date();
    const started = await this.sprintRepo.save(sprint);
    this.eventClient.emit('sprint.started', {
      projectId: started.projectId,
      sprintId: started.id,
      orgId: payload.orgId,
      actorUserId: payload.userId,
    });
    return started;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.COMPLETE_SPRINT)
  async completeSprint(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      sprintId: string;
      velocity?: number;
      authRole?: string;
      /** JP-050: move incomplete issues before closing sprint */
      incompleteIssueStrategy?: 'backlog' | 'next_sprint' | 'keep';
      nextSprintId?: string | null;
    },
  ) {
    const sprint = await this.sprintRepo.findOne({
      where: { id: payload.sprintId },
    });
    if (!sprint) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Sprint not found' });
    }
    if (sprint.status === SprintStatus.Completed) {
      return sprint;
    }
    if (sprint.status !== SprintStatus.Active) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Only active sprints can be completed',
      });
    }
    await this.projectService.assertViewAccess(
      payload.userId,
      sprint.projectId,
      payload.orgId,
      payload.authRole,
    );
    const strategy = payload.incompleteIssueStrategy ?? 'keep';
    if (strategy !== 'keep') {
      if (strategy === 'next_sprint' && !payload.nextSprintId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'nextSprintId is required when incompleteIssueStrategy is next_sprint',
        });
      }
      if (strategy === 'next_sprint' && payload.nextSprintId) {
        const nextSprint = await this.sprintRepo.findOne({
          where: { id: payload.nextSprintId, projectId: sprint.projectId },
        });
        if (!nextSprint) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'nextSprintId must belong to the same project',
          });
        }
      }
      await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.SPRINT_COMPLETE_RESOLVE, {
          userId: payload.userId,
          orgId: payload.orgId,
          projectId: sprint.projectId,
          sprintId: payload.sprintId,
          strategy,
          nextSprintId: payload.nextSprintId ?? null,
          authRole: payload.authRole,
        }),
      );
    }
    const snapshot = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.SPRINT_SNAPSHOT, {
        userId: payload.userId,
        orgId: payload.orgId,
        projectId: sprint.projectId,
        sprintId: payload.sprintId,
        authRole: payload.authRole,
      }),
    ).catch(() => null);
    if (snapshot) {
      await this.sprintSnapshotRepo.save(
        this.sprintSnapshotRepo.create({
          sprintId: sprint.id,
          projectId: sprint.projectId,
          payload: snapshot as Record<string, unknown>,
        }),
      );
    }
    sprint.status = SprintStatus.Completed;
    sprint.completedAt = new Date();
    if (payload.velocity !== undefined) {
      sprint.velocity = payload.velocity;
    }
    const completed = await this.sprintRepo.save(sprint);
    this.eventClient.emit('sprint.completed', {
      projectId: completed.projectId,
      sprintId: completed.id,
      orgId: payload.orgId,
      actorUserId: payload.userId,
    });
    this.eventClient.emit('sprint_completed', {
      projectId: completed.projectId,
      sprintId: completed.id,
      orgId: payload.orgId,
      actorUserId: payload.userId,
    });
    return completed;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.ARCHIVE_SPRINT)
  async archiveSprint(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      sprintId: string;
      authRole?: string;
    },
  ) {
    const sprint = await this.sprintRepo.findOne({ where: { id: payload.sprintId } });
    if (!sprint) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Sprint not found' });
    }
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      sprint.projectId,
      payload.orgId,
      payload.authRole,
      'sprint:manage',
    );
    sprint.isArchived = true;
    sprint.archivedAt = new Date();
    await this.sprintRepo.save(sprint);
    this.eventClient.emit('sprint.archived', {
      projectId: sprint.projectId,
      sprintId: sprint.id,
      orgId: payload.orgId,
      actorUserId: payload.userId,
    });
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CANCEL_SPRINT)
  async cancelSprint(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      sprintId: string;
      authRole?: string;
    },
  ) {
    const sprint = await this.sprintRepo.findOne({ where: { id: payload.sprintId } });
    if (!sprint) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Sprint not found' });
    }
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      sprint.projectId,
      payload.orgId,
      payload.authRole,
      'sprint:manage',
    );
    if (sprint.status === SprintStatus.Completed) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Completed sprint cannot be cancelled',
      });
    }
    sprint.status = SprintStatus.Cancelled;
    const saved = await this.sprintRepo.save(sprint);
    this.eventClient.emit('sprint.cancelled', {
      projectId: saved.projectId,
      sprintId: saved.id,
      orgId: payload.orgId,
      actorUserId: payload.userId,
    });
    return saved;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_LABELS)
  async listLabels(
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
    return this.labelRepo.find({
      where: { projectId: payload.projectId },
      order: { name: 'ASC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_LABEL)
  async createLabel(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      color?: string | null;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const name = payload.name?.trim();
    if (!name) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Label name required',
      });
    }
    return this.labelRepo.save(
      this.labelRepo.create({
        projectId: payload.projectId,
        name: name.slice(0, 100),
        color: payload.color ?? null,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_LABEL)
  async updateLabel(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      labelId: string;
      name?: string;
      color?: string | null;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const label = await this.labelRepo.findOne({
      where: { id: payload.labelId, projectId: payload.projectId },
    });
    if (!label) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Label not found' });
    }
    if (payload.name !== undefined) label.name = payload.name.trim().slice(0, 100);
    if (payload.color !== undefined) label.color = payload.color;
    return this.labelRepo.save(label);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_LABEL)
  async deleteLabel(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      labelId: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const result = await this.labelRepo.delete({
      id: payload.labelId,
      projectId: payload.projectId,
    });
    return { success: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_EPICS)
  async listEpics(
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
    return firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST_EPICS, {
        userId: payload.userId,
        orgId: payload.orgId,
        projectId: payload.projectId,
        authRole: payload.authRole,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_EPIC)
  async getEpic(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      epicId: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    return firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_EPIC, {
        userId: payload.userId,
        orgId: payload.orgId,
        epicId: payload.epicId,
        authRole: payload.authRole,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_EPIC_CHILDREN)
  async listEpicChildren(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      epicId: string;
      page?: number;
      limit?: number;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    return firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST_EPIC_CHILDREN, {
        userId: payload.userId,
        orgId: payload.orgId,
        epicId: payload.epicId,
        page: payload.page,
        limit: payload.limit,
        authRole: payload.authRole,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_BOARD)
  async getBoard(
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
    let board = await this.getDefaultBoard(payload.projectId);
    if (!board) {
      const project = await this.projectRepo.findOne({
        where: { id: payload.projectId, organizationId: payload.orgId },
      });
      if (!project) {
        throw new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });
      }
      const workflow = await this.workflowRepo.save(
        this.workflowRepo.create({
          projectId: payload.projectId,
          name: 'Default Workflow',
          isDefault: true,
          configV2: this.defaultWorkflowV2(),
        }),
      );
      board = await this.boardRepo.save(
        this.boardRepo.create({
          projectId: payload.projectId,
          name: 'Default Board',
          isDefault: true,
          workflowId: workflow.id,
          type: project.type,
          columns: [],
          swimlaneType: null,
          wipLimits: null,
          boardFilter: null,
        }),
      );
    }
    return board;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_BOARD)
  async updateBoard(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      type?: string;
      columns?: Array<Record<string, unknown>>;
      swimlaneType?: string | null;
      wipLimits?: Record<string, unknown> | null;
      boardFilter?: Record<string, unknown> | null;
      workflowV2?: unknown;
      authRole?: string;
      role?: string;
    },
  ) {
    const allowed = await this.isProjectAdminOrOrgAdmin(
      payload.userId,
      payload.role,
      payload.projectId,
    );
    if (!allowed) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Insufficient permissions' });
    }
    let board = await this.getDefaultBoard(payload.projectId);
    if (!board) {
      board = this.boardRepo.create({
        projectId: payload.projectId,
        name: 'Default Board',
        isDefault: true,
        columns: [],
        boardFilter: null,
      });
    }
    if (payload.workflowV2 !== undefined) {
      const wf = assertValidWorkflowConfigV2(payload.workflowV2);
      let workflow = board.workflowId
        ? await this.workflowRepo.findOne({ where: { id: board.workflowId } })
        : null;
      if (!workflow) {
        workflow = this.workflowRepo.create({
          projectId: payload.projectId,
          name: `${board.name} Workflow`,
          isDefault: false,
          configV2: wf,
        });
      } else {
        workflow.configV2 = wf;
      }
      workflow = await this.workflowRepo.save(workflow);
      board.workflowId = workflow.id;
    }
    if (payload.type !== undefined) board.type = payload.type;
    if (payload.columns !== undefined) {
      this.assertUniqueStatusMapping(
        payload.columns.map((c) => ({
          id: String((c as { id?: string }).id ?? ''),
          mappedStatusIds: Array.isArray(
            (c as { mappedStatusIds?: unknown }).mappedStatusIds,
          )
            ? ((c as { mappedStatusIds: unknown[] }).mappedStatusIds.map(String))
            : [],
        })),
      );
      board.columns = payload.columns;
    }
    if (payload.swimlaneType !== undefined) board.swimlaneType = payload.swimlaneType;
    if (payload.wipLimits !== undefined) board.wipLimits = payload.wipLimits;
    if (payload.boardFilter !== undefined) board.boardFilter = payload.boardFilter;
    return this.boardRepo.save(board);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_VERSIONS)
  async listVersions(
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
    return this.versionRepo.find({
      where: { projectId: payload.projectId },
      order: { createdAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_VERSION)
  async createVersion(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      description?: string;
      releaseDate?: string;
      startDate?: string;
      status?: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    return this.versionRepo.save(
      this.versionRepo.create({
        projectId: payload.projectId,
        name: payload.name,
        description: payload.description ?? null,
        releaseDate: payload.releaseDate ?? null,
        startDate: payload.startDate ?? null,
        status: payload.status ?? 'unreleased',
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_VERSION)
  async updateVersion(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      versionId: string;
      name?: string;
      description?: string | null;
      releaseDate?: string | null;
      startDate?: string | null;
      status?: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const version = await this.versionRepo.findOne({
      where: { id: payload.versionId, projectId: payload.projectId },
    });
    if (!version) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Version not found' });
    }
    if (payload.name !== undefined) version.name = payload.name.trim().slice(0, 150);
    if (payload.description !== undefined) version.description = payload.description;
    if (payload.releaseDate !== undefined) version.releaseDate = payload.releaseDate;
    if (payload.startDate !== undefined) version.startDate = payload.startDate;
    if (payload.status !== undefined) version.status = payload.status;
    return this.versionRepo.save(version);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_VERSION)
  async deleteVersion(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      versionId: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const result = await this.versionRepo.delete({
      id: payload.versionId,
      projectId: payload.projectId,
    });
    return { success: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.ALLOCATE_ISSUE_KEY)
  async allocateIssueKey(
    @Payload() payload: { projectId: string; orgId: string },
  ): Promise<{ issueKey: string; sequence: number }> {
    const project = await this.projectRepo.findOne({
      where: { id: payload.projectId, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });
    }
    let seq = await this.keySeqRepo.findOne({
      where: { projectId: payload.projectId },
    });
    if (!seq) {
      seq = await this.keySeqRepo.save(
        this.keySeqRepo.create({ projectId: payload.projectId, lastIssueNumber: 0 }),
      );
    }
    seq.lastIssueNumber += 1;
    await this.keySeqRepo.save(seq);
    return {
      issueKey: `${project.key}-${seq.lastIssueNumber}`,
      sequence: seq.lastIssueNumber,
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_AUTOMATION_RULES)
  async listAutomationRules(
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
    return this.automationService.listRules(payload.projectId);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_AUTOMATION_RULE)
  async updateAutomationRule(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      ruleId: string;
      isActive?: boolean;
      authRole?: string;
    },
  ) {
    const ok = await this.isProjectAdminOrOrgAdmin(
      payload.userId,
      payload.authRole,
      payload.projectId,
    );
    if (!ok) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Project admin or org admin required',
      });
    }
    const project = await this.projectRepo.findOne({
      where: { id: payload.projectId, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });
    }
    if (payload.isActive === undefined) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'isActive is required',
      });
    }
    const updated = await this.automationService.setRuleActive(
      payload.projectId,
      payload.ruleId,
      payload.isActive,
    );
    if (!updated) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Rule not found' });
    }
    return updated;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CHECK_CAPABILITY)
  async checkCapability(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
      capability: ProjectCapability;
      resource?: ProjectCapabilityResource;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      payload.capability,
      payload.resource,
    );
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_WORKFLOW)
  async getWorkflow(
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
    const project = await this.projectRepo.findOne({
      where: { id: payload.projectId, organizationId: payload.orgId },
    });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }
    const board = await this.getDefaultBoard(payload.projectId);
    if (board?.workflowId) {
      const wf = await this.workflowRepo.findOne({ where: { id: board.workflowId } });
      if (wf?.configV2) {
        const transitions = wf.configV2.transitions.reduce<Record<string, string[]>>(
          (acc, t) => {
            const from = wf.configV2.statuses.find((s) => s.id === t.fromStatusId)?.key;
            const to = wf.configV2.statuses.find((s) => s.id === t.toStatusId)?.key;
            if (!from || !to) return acc;
            acc[from] = acc[from] ?? [];
            if (!acc[from].includes(to)) acc[from].push(to);
            return acc;
          },
          {},
        );
        return {
          workflow: {
            version: 1 as const,
            transitions,
          },
          workflowV2: wf.configV2,
        };
      }
    }

    const raw = project.workflowConfig;
    if (raw == null) {
      return { workflow: DEFAULT_WORKFLOW_CONFIG_V1 };
    }
    try {
      return { workflow: assertValidWorkflowConfig(raw) };
    } catch {
      return { workflow: DEFAULT_WORKFLOW_CONFIG_V1 };
    }
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const projects = await this.projectRepo.find({ where: { organizationId: orgId } });
    const projectIds = projects.map((p) => p.id);
    const [members, sprints] = await Promise.all([
      projectIds.length
        ? this.projectMemberRepo.find({ where: { projectId: In(projectIds) } })
        : [],
      projectIds.length
        ? this.sprintRepo.find({ where: { projectId: In(projectIds) } })
        : [],
    ]);
    return {
      projects,
      members,
      sprints,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const result = await this.projectRepo.delete({ organizationId: payload.orgId });
    return {
      deleted: true,
      orgId: payload.orgId,
      mode: 'hard_delete',
      projectsRemoved: result.affected ?? 0,
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_PROJECT_TEMPLATES)
  async listProjectTemplates() {
    return this.templateRepo.find({ order: { name: 'ASC' } });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_FROM_TEMPLATE)
  async createFromTemplate(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      templateSlug: string;
      name: string;
      key?: string;
    },
  ) {
    const template = await this.templateRepo.findOne({
      where: { slug: payload.templateSlug },
    });
    if (!template) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Template not found' });
    }
    const project = await this.createProject({
      userId: payload.userId,
      orgId: payload.orgId,
      name: payload.name,
      key: payload.key,
      type: 'kanban',
    });

    const projectId = (project as { id: string }).id;
    const board = await this.getDefaultBoard(projectId);

    // Apply template columns when provided (replace default board columns).
    const templateCols = Array.isArray(template.defaultColumns)
      ? (template.defaultColumns as Array<{
          name?: string;
          position?: number;
          color?: string;
          isDoneCol?: boolean;
          mappedStatusIds?: string[];
        }>)
      : [];
    if (board && templateCols.length > 0) {
      await this.columnRepo.delete({ projectId, boardId: board.id });
      const savedCols = await this.columnRepo.save(
        templateCols.map((c, idx) =>
          this.columnRepo.create({
            projectId,
            boardId: board.id,
            name: String(c.name ?? `Column ${idx + 1}`).slice(0, 100),
            position: c.position ?? idx + 1,
            color: c.color ?? '#6B7280',
            isDoneCol: Boolean(c.isDoneCol),
            mappedStatusIds: Array.isArray(c.mappedStatusIds)
              ? c.mappedStatusIds
              : [],
          }),
        ),
      );
      board.columns = savedCols.map((c) => ({
        id: c.id,
        name: c.name,
        position: c.position,
        color: c.color,
        isDoneCol: c.isDoneCol,
        mappedStatusIds: c.mappedStatusIds,
      }));
      await this.boardRepo.save(board);
    }

    // Seed project labels from default_issue_types when they look like label names.
    const types = Array.isArray(template.defaultIssueTypes)
      ? template.defaultIssueTypes
      : [];
    for (const t of types) {
      const name =
        typeof t === 'string'
          ? t
          : String((t as { name?: string; label?: string })?.name ?? (t as { label?: string })?.label ?? '');
      const trimmed = name.trim();
      if (!trimmed) continue;
      const knownTypes = new Set(['epic', 'story', 'task', 'bug', 'subtask']);
      if (knownTypes.has(trimmed.toLowerCase())) continue;
      const existing = await this.labelRepo.findOne({
        where: { projectId, name: trimmed.slice(0, 100) },
      });
      if (!existing) {
        await this.labelRepo.save(
          this.labelRepo.create({
            projectId,
            name: trimmed.slice(0, 100),
            color: null,
          }),
        );
      }
    }

    this.eventClient.emit('project.created', {
      projectId,
      orgId: payload.orgId,
      userId: payload.userId,
      templateId: template.id,
      templateSlug: template.slug,
    });

    return {
      project,
      template: {
        slug: template.slug,
        name: template.name,
        appliedColumns: templateCols.length,
      },
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_MILESTONES)
  async listMilestones(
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
    return this.milestoneRepo.find({
      where: { projectId: payload.projectId, organizationId: payload.orgId },
      order: { sortOrder: 'ASC', targetDate: 'ASC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_MILESTONE)
  async createMilestone(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      name: string;
      description?: string;
      targetDate?: string;
      status?: string;
      sortOrder?: number;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const name = payload.name?.trim();
    if (!name) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Milestone name required',
      });
    }
    return this.milestoneRepo.save(
      this.milestoneRepo.create({
        organizationId: payload.orgId,
        projectId: payload.projectId,
        name: name.slice(0, 200),
        description: payload.description ?? null,
        targetDate: payload.targetDate ?? null,
        status: payload.status ?? 'planned',
        sortOrder: payload.sortOrder ?? 0,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_MILESTONE)
  async updateMilestone(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      milestoneId: string;
      name?: string;
      description?: string | null;
      targetDate?: string | null;
      status?: string;
      sortOrder?: number;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const milestone = await this.milestoneRepo.findOne({
      where: {
        id: payload.milestoneId,
        projectId: payload.projectId,
        organizationId: payload.orgId,
      },
    });
    if (!milestone) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Milestone not found' });
    }
    if (payload.name !== undefined) milestone.name = payload.name.trim().slice(0, 200);
    if (payload.description !== undefined) milestone.description = payload.description;
    if (payload.targetDate !== undefined) milestone.targetDate = payload.targetDate;
    if (payload.status !== undefined) milestone.status = payload.status;
    if (payload.sortOrder !== undefined) milestone.sortOrder = payload.sortOrder;
    return this.milestoneRepo.save(milestone);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_MILESTONE)
  async deleteMilestone(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      milestoneId: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const result = await this.milestoneRepo.delete({
      id: payload.milestoneId,
      projectId: payload.projectId,
      organizationId: payload.orgId,
    });
    return { success: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_RISKS)
  async listRisks(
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
    return this.riskRepo.find({
      where: { projectId: payload.projectId, organizationId: payload.orgId },
      order: { createdAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_RISK)
  async createRisk(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      title: string;
      description?: string;
      probability?: string;
      impact?: string;
      status?: string;
      ownerUserId?: string;
      mitigation?: string;
      relatedIssueId?: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const title = payload.title?.trim();
    if (!title) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Risk title required',
      });
    }
    return this.riskRepo.save(
      this.riskRepo.create({
        organizationId: payload.orgId,
        projectId: payload.projectId,
        title: title.slice(0, 300),
        description: payload.description ?? null,
        probability: payload.probability ?? 'medium',
        impact: payload.impact ?? 'medium',
        status: payload.status ?? 'open',
        ownerUserId: payload.ownerUserId ?? null,
        mitigation: payload.mitigation ?? null,
        relatedIssueId: payload.relatedIssueId ?? null,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_RISK)
  async updateRisk(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      riskId: string;
      title?: string;
      description?: string | null;
      probability?: string;
      impact?: string;
      status?: string;
      ownerUserId?: string | null;
      mitigation?: string | null;
      relatedIssueId?: string | null;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const risk = await this.riskRepo.findOne({
      where: {
        id: payload.riskId,
        projectId: payload.projectId,
        organizationId: payload.orgId,
      },
    });
    if (!risk) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Risk not found' });
    }
    if (payload.title !== undefined) risk.title = payload.title.trim().slice(0, 300);
    if (payload.description !== undefined) risk.description = payload.description;
    if (payload.probability !== undefined) risk.probability = payload.probability;
    if (payload.impact !== undefined) risk.impact = payload.impact;
    if (payload.status !== undefined) risk.status = payload.status;
    if (payload.ownerUserId !== undefined) risk.ownerUserId = payload.ownerUserId;
    if (payload.mitigation !== undefined) risk.mitigation = payload.mitigation;
    if (payload.relatedIssueId !== undefined) risk.relatedIssueId = payload.relatedIssueId;
    return this.riskRepo.save(risk);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_RISK)
  async deleteRisk(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      riskId: string;
      authRole?: string;
    },
  ) {
    await this.projectPermission.assertCapabilityAsync(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
      'board:configure',
    );
    const result = await this.riskRepo.delete({
      id: payload.riskId,
      projectId: payload.projectId,
      organizationId: payload.orgId,
    });
    return { success: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_ROADMAP)
  async getRoadmap(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      from?: string;
      to?: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );

    const [versions, milestones, epicsRaw] = await Promise.all([
      this.versionRepo.find({
        where: { projectId: payload.projectId },
        order: { releaseDate: 'ASC' },
      }),
      this.milestoneRepo.find({
        where: { projectId: payload.projectId, organizationId: payload.orgId },
        order: { targetDate: 'ASC', sortOrder: 'ASC' },
      }),
      firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.LIST_EPICS, {
          userId: payload.userId,
          orgId: payload.orgId,
          projectId: payload.projectId,
          authRole: payload.authRole,
        }),
      ).catch(() => [] as unknown[]),
    ]);

    const epics = Array.isArray(epicsRaw)
      ? epicsRaw
      : Array.isArray((epicsRaw as { data?: unknown[] })?.data)
        ? (epicsRaw as { data: unknown[] }).data
        : [];

    const inRange = (
      start: string | null | undefined,
      end: string | null | undefined,
    ): boolean => {
      // Undated initiatives always stay on the roadmap (Jira-style).
      if (!start && !end) return true;
      if (payload.from && end && end < payload.from) return false;
      if (payload.to && start && start > payload.to) return false;
      if (payload.from && !end && start && start < payload.from) return false;
      if (payload.to && !start && end && end > payload.to) return false;
      return true;
    };

    const epicRows = epics
      .map((e) => {
        const row = e as {
          id: string;
          key?: string;
          title?: string;
          status?: string;
          statusCategory?: string;
          startDate?: string | null;
          dueDate?: string | null;
          dateSource?: string;
          explicitStartDate?: string | null;
          explicitDueDate?: string | null;
          rolledStartDate?: string | null;
          rolledDueDate?: string | null;
          childCount?: number;
          doneCount?: number;
          storyPointsSum?: number;
          storyPointsDone?: number;
          progressPct?: number;
        };
        return {
          id: row.id,
          key: row.key ?? null,
          title: row.title ?? null,
          status: row.status ?? null,
          statusCategory: row.statusCategory ?? 'todo',
          startDate: row.startDate ?? null,
          dueDate: row.dueDate ?? null,
          dateSource: (row.dateSource ?? 'none') as
            | 'explicit'
            | 'rolled_up'
            | 'none',
          explicitStartDate: row.explicitStartDate ?? null,
          explicitDueDate: row.explicitDueDate ?? null,
          rolledStartDate: row.rolledStartDate ?? null,
          rolledDueDate: row.rolledDueDate ?? null,
          childCount: row.childCount ?? 0,
          doneCount: row.doneCount ?? 0,
          storyPointsSum: row.storyPointsSum ?? 0,
          storyPointsDone: row.storyPointsDone ?? 0,
          progressPct: row.progressPct ?? 0,
          kind: 'epic' as const,
        };
      })
      .filter((e) => inRange(e.startDate, e.dueDate));

    const epicIds = epicRows.map((e) => e.id);
    let dependencies: Array<{ fromId: string; toId: string; linkType: 'blocks' }> =
      [];
    if (epicIds.length >= 2) {
      const linkRes = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.LIST_LINKS_AMONG, {
          userId: payload.userId,
          orgId: payload.orgId,
          issueIds: epicIds,
          authRole: payload.authRole,
        }),
      ).catch(() => ({ dependencies: [] as typeof dependencies }));
      dependencies =
        (linkRes as { dependencies?: typeof dependencies })?.dependencies ?? [];
    }

    const versionRows = versions
      .filter((v) => inRange(v.startDate, v.releaseDate))
      .map((v) => ({
        id: v.id,
        name: v.name,
        description: v.description,
        startDate: v.startDate,
        releaseDate: v.releaseDate,
        status: v.status,
        kind: 'version' as const,
      }));

    const milestoneRows = milestones
      .filter((m) => {
        if (!m.targetDate) return true;
        if (payload.from && m.targetDate < payload.from) return false;
        if (payload.to && m.targetDate > payload.to) return false;
        return true;
      })
      .map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        targetDate: m.targetDate,
        status: m.status,
        sortOrder: m.sortOrder,
        kind: 'milestone' as const,
      }));

    return {
      projectId: payload.projectId,
      from: payload.from ?? null,
      to: payload.to ?? null,
      epics: epicRows,
      versions: versionRows,
      milestones: milestoneRows,
      dependencies,
      meta: {
        epicCount: epicRows.length,
        versionCount: versionRows.length,
        milestoneCount: milestoneRows.length,
        dependencyCount: dependencies.length,
      },
    };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.GET_CAPACITY)
  async getCapacity(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      sprintId?: string;
      authRole?: string;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );

    let sprint: Sprint | null = null;
    if (payload.sprintId) {
      sprint = await this.sprintRepo.findOne({
        where: { id: payload.sprintId, projectId: payload.projectId },
      });
    } else {
      sprint = await this.sprintRepo.findOne({
        where: {
          projectId: payload.projectId,
          status: SprintStatus.Active,
        },
        order: { startDate: 'DESC' },
      });
    }

    const members = await this.projectMemberRepo.find({
      where: { projectId: payload.projectId },
    });

    let sprintStats: {
      issueCount?: number;
      completedIssueCount?: number;
      totalStoryPoints?: number;
      completedStoryPoints?: number;
    } | null = null;
    if (sprint) {
      sprintStats = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.SPRINT_STATS, {
          userId: payload.userId,
          orgId: payload.orgId,
          projectId: payload.projectId,
          sprintId: sprint.id,
          authRole: payload.authRole,
        }),
      ).catch(() => null);
    }

    const capacityPoints = sprint?.capacity ?? null;
    const committedPoints = sprintStats?.totalStoryPoints ?? 0;
    const remainingCapacity =
      capacityPoints != null ? Math.max(0, capacityPoints - committedPoints) : null;

    return {
      projectId: payload.projectId,
      sprint: sprint
        ? {
            id: sprint.id,
            name: sprint.name,
            status: sprint.status,
            startDate: sprint.startDate,
            endDate: sprint.endDate,
            capacity: sprint.capacity,
          }
        : null,
      memberCount: members.length,
      capacityPoints,
      committedPoints,
      remainingCapacity,
      utilizationPct:
        capacityPoints != null && capacityPoints > 0
          ? Math.round((committedPoints / capacityPoints) * 1000) / 10
          : null,
      sprintStats,
    };
  }
}

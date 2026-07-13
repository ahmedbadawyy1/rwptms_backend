import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { Project } from '../entities/project.entity';
import { ProjectMember } from '../entities/project-member.entity';

@Injectable()
export class ProjectService {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectMember)
    private readonly projectMemberRepo: Repository<ProjectMember>,
    @InjectRepository(KanbanColumn)
    private readonly columnRepo: Repository<KanbanColumn>,
  ) {}

  async assertMembership(
    userId: string,
    projectId: string,
    orgId?: string,
  ): Promise<void> {
    const qb = this.projectMemberRepo
      .createQueryBuilder('pm')
      .innerJoin(Project, 'p', 'p.id = pm.project_id')
      .where('pm.user_id = :userId', { userId })
      .andWhere('pm.project_id = :projectId', { projectId });

    if (orgId && orgId.trim()) {
      qb.andWhere('p.organization_id = :orgId', { orgId });
    }

    const member = await qb.getOne();

    if (!member) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a project member',
      });
    }
  }

  /**
   * Same rules as PROJECT.LIST: org_admin / super_admin / manager may view any
   * project in the org; others must be in project_members.
   */
  async assertViewAccess(
    userId: string,
    projectId: string,
    orgId: string | undefined,
    authRole?: string,
  ): Promise<void> {
    const r = (authRole ?? '').toLowerCase();
    const seesAllOrg =
      r === 'org_admin' || r === 'super_admin' || r === 'manager';
    if (seesAllOrg && orgId?.trim()) {
      const project = await this.projectRepo.findOne({
        where: { id: projectId, organizationId: orgId },
      });
      if (!project) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Project not found',
        });
      }
      return;
    }
    await this.assertMembership(userId, projectId, orgId);
  }

  async computeProgress(
    projectId: string,
    orgId: string,
    taskClient: ClientProxy,
  ): Promise<{
    totalCount: number;
    todoCount: number;
    inProgressCount: number;
    reviewCount: number;
    doneCount: number;
    overdueCount: number;
    cancelledCount: number;
    progressPct: number;
    completionPct: number;
  }> {
    try {
      const stats = await firstValueFrom(
        taskClient.send(NATS_PATTERNS.TASK.PROJECT_PROGRESS_STATS, {
          projectId,
          orgId,
        }),
      );
      const totalCount = stats.totalCount ?? 0;
      const todoCount = stats.todoCount ?? 0;
      const inProgressCount = stats.inProgressCount ?? 0;
      const reviewCount = stats.reviewCount ?? 0;
      const doneCount = stats.doneCount ?? 0;
      const overdueCount = stats.overdueCount ?? 0;
      const cancelledCount = stats.cancelledCount ?? 0;
      const progressPct =
        totalCount > 0 ? Number(((doneCount / totalCount) * 100).toFixed(1)) : 0;
      return {
        totalCount,
        todoCount,
        inProgressCount,
        reviewCount,
        doneCount,
        overdueCount,
        cancelledCount,
        progressPct,
        completionPct: progressPct,
      };
    } catch {
      return {
        totalCount: 0,
        todoCount: 0,
        inProgressCount: 0,
        reviewCount: 0,
        doneCount: 0,
        overdueCount: 0,
        cancelledCount: 0,
        progressPct: 0,
        completionPct: 0,
      };
    }
  }

  async getKanbanBoard(
    projectId: string,
    orgId: string,
    boardId: string | null,
    boardFilter: Record<string, unknown> | null,
    taskClient: ClientProxy,
    timeClient: ClientProxy,
  ): Promise<{ columns: Array<KanbanColumn & { tasks: unknown[] }> }> {
    const columns = await this.columnRepo.find({
      where: boardId ? { projectId, boardId } : { projectId },
      order: { position: 'ASC' },
    });

    let tasks: Array<Record<string, unknown>> = [];
    try {
      const result = await firstValueFrom(
        taskClient.send(NATS_PATTERNS.TASK.LIST_FOR_KANBAN, {
          orgId,
          projectId,
          callerService: 'project-svc',
          columns: columns.map((c) => ({
            id: c.id,
            name: c.name,
            position: c.position,
            isDoneCol: c.isDoneCol,
          })),
        }),
      );
      tasks = Array.isArray(result) ? result : [];
    } catch {
      tasks = [];
    }
    if (boardFilter) {
      const assigneeIds = Array.isArray(boardFilter.assigneeIds)
        ? new Set(boardFilter.assigneeIds.map(String))
        : null;
      const labels = Array.isArray(boardFilter.labels)
        ? new Set(boardFilter.labels.map(String))
        : null;
      const issueTypes = Array.isArray(boardFilter.issueTypes)
        ? new Set(boardFilter.issueTypes.map(String))
        : null;
      const sprintId =
        typeof boardFilter.sprintId === 'string' ? boardFilter.sprintId : null;
      tasks = tasks.filter((t) => {
        if (assigneeIds && !assigneeIds.has(String(t.assigneeId ?? ''))) return false;
        if (issueTypes && !issueTypes.has(String(t.issueType ?? ''))) return false;
        if (sprintId !== null && String(t.sprintId ?? '') !== sprintId) return false;
        if (labels) {
          const taskLabels = Array.isArray(t.tags) ? t.tags.map(String) : [];
          if (!taskLabels.some((l) => labels.has(l))) return false;
        }
        return true;
      });
    }

    let activeTaskIds = new Set<string>();
    try {
      const ids = tasks
        .map((t) => (typeof t.id === 'string' ? t.id : null))
        .filter((id): id is string => id !== null);
      if (ids.length > 0) {
        const active = await firstValueFrom(
          timeClient.send('time.active_timers_for_tasks', { taskIds: ids }),
        );
        activeTaskIds = new Set(active ?? []);
      }
    } catch {
      activeTaskIds = new Set<string>();
    }

    const today = new Date();
    const mapped = columns.map((column) => {
      const columnTasks = tasks
        .filter((task) => task.columnId === column.id)
        .sort((a, b) => {
          const ra = String((a.rank ?? a.position ?? '') as string);
          const rb = String((b.rank ?? b.position ?? '') as string);
          return ra.localeCompare(rb);
        })
        .map((task) => {
          const dueDate = task.dueDate ? new Date(String(task.dueDate)) : null;
          const status = String(task.status ?? '');
          const isOverdue = !!dueDate && dueDate < today && status !== 'done';
          return {
            id: task.id,
            title: task.title,
            priority: task.priority,
            assignee: task.assignee ?? null,
            dueDate: task.dueDate ?? null,
            estimatedHours: task.estimatedHours ?? null,
            actualHours: task.actualHours ?? null,
            status: task.status,
            isOverdue,
            hasActiveTimer:
              typeof task.id === 'string' && activeTaskIds.has(task.id),
          };
        });

      return {
        ...column,
        tasks: columnTasks,
      };
    });

    return { columns: mapped };
  }
}

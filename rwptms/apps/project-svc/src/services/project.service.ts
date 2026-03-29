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
    taskClient: ClientProxy,
  ): Promise<{
    todoCount: number;
    inProgressCount: number;
    reviewCount: number;
    doneCount: number;
    completionPct: number;
  }> {
    try {
      const stats = await firstValueFrom(
        taskClient.send(NATS_PATTERNS.TASK.PROJECT_STATUS_COUNTS, {
          projectId,
        }),
      );
      const todoCount = stats.todoCount ?? 0;
      const inProgressCount = stats.inProgressCount ?? 0;
      const reviewCount = stats.reviewCount ?? 0;
      const doneCount = stats.doneCount ?? 0;
      const total = todoCount + inProgressCount + reviewCount + doneCount;
      return {
        todoCount,
        inProgressCount,
        reviewCount,
        doneCount,
        completionPct: total > 0 ? Math.round((doneCount / total) * 100) : 0,
      };
    } catch {
      return {
        todoCount: 0,
        inProgressCount: 0,
        reviewCount: 0,
        doneCount: 0,
        completionPct: 0,
      };
    }
  }

  async getKanbanBoard(
    projectId: string,
    taskClient: ClientProxy,
    timeClient: ClientProxy,
  ): Promise<{ columns: Array<KanbanColumn & { tasks: unknown[] }> }> {
    const columns = await this.columnRepo.find({
      where: { projectId },
      order: { position: 'ASC' },
    });

    let tasks: Array<Record<string, unknown>> = [];
    try {
      const result = await firstValueFrom(
        taskClient.send(NATS_PATTERNS.TASK.LIST_FOR_KANBAN, { projectId }),
      );
      tasks = Array.isArray(result) ? result : [];
    } catch {
      tasks = [];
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
        .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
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

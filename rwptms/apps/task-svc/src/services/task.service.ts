import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import {
  Task,
  TaskComment,
  TaskDependency,
  TaskHistory,
  TaskAttachment,
} from '../entities';
import type { TaskStatus } from '../entities/task.entity';
import { NATS_PATTERNS } from '@rwptms/shared';

/** Column names created by default in project-svc (position 1..4) */
const STATUS_COLUMN_NAMES: Record<TaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'Review',
  done: 'Done',
  cancelled: 'Cancelled',
};

/** Map column name / isDoneCol → status (single source of truth: column drives status) */
const COLUMN_NAME_TO_STATUS: Record<string, TaskStatus> = {
  'To Do': 'todo',
  'In Progress': 'in_progress',
  Review: 'review',
  Done: 'done',
};

@Injectable()
export class TaskService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Task) private readonly taskRepo: Repository<Task>,
    @InjectRepository(TaskHistory)
    private readonly historyRepo: Repository<TaskHistory>,
    @InjectRepository(TaskDependency)
    private readonly depRepo: Repository<TaskDependency>,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
  ) {}

  async getColumnsForProject(
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<
    Array<{ id: string; name: string; position: number; isDoneCol: boolean }>
  > {
    const result = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId,
        orgId,
        id: projectId,
        authRole,
      }),
    ).catch((err) => {
      throw err?.code
        ? err
        : new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });
    });
    if (!result?.columns || !Array.isArray(result.columns)) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project or columns not found',
      });
    }
    return result.columns as Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
    }>;
  }

  /**
   * Derive status from column (single source of truth: columnId → status).
   * Used when creating a task or when moving a task to another column (reorder).
   */
  async resolveStatusFromColumnId(
    projectId: string,
    columnId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<TaskStatus> {
    const columns = await this.getColumnsForProject(
      projectId,
      userId,
      orgId,
      authRole,
    );
    const col = columns.find((c) => c.id === columnId);
    if (!col)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Column not found',
      });
    if (col.isDoneCol) return 'done';
    return COLUMN_NAME_TO_STATUS[col.name] ?? 'todo';
  }

  /** Resolve column id for a given status (for CHANGE_STATUS). Done uses isDoneCol; others by name/position. */
  async resolveColumnIdForStatus(
    projectId: string,
    status: TaskStatus,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<string> {
    const columns = await this.getColumnsForProject(
      projectId,
      userId,
      orgId,
      authRole,
    );
    if (status === 'done') {
      const doneCol = columns.find((c) => c.isDoneCol);
      if (!doneCol)
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Project has no Done column',
        });
      return doneCol.id;
    }
    if (status === 'cancelled') {
      // Keep task in current column when cancelling; caller will not change column for cancelled
      const doneCol =
        columns.find((c) => c.isDoneCol) ?? columns[columns.length - 1];
      return doneCol.id;
    }
    const name = STATUS_COLUMN_NAMES[status];
    const col =
      columns.find((c) => c.name === name) ??
      columns.find(
        (_, i) => i === ['todo', 'in_progress', 'review'].indexOf(status),
      );
    if (!col)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `No column for status ${status}`,
      });
    return col.id;
  }

  async recordHistory(
    taskId: string,
    changedBy: string,
    fieldName: string,
    oldValue: string | null,
    newValue: string | null,
  ): Promise<void> {
    await this.historyRepo.insert({
      taskId,
      changedBy,
      fieldName,
      oldValue,
      newValue,
    });
  }

  async findOneOrThrow(id: string, projectId?: string): Promise<Task> {
    const where: { id: string; projectId?: string } = { id };
    if (projectId) where.projectId = projectId;
    const task = await this.taskRepo.findOne({ where });
    if (!task)
      throw new RpcException({ code: 'NOT_FOUND', message: 'Task not found' });
    return task;
  }

  async assertProjectMembership(
    userId: string,
    orgId: string,
    projectId: string,
    authRole?: string,
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
          userId,
          orgId,
          id: projectId,
          authRole,
        }),
      );
    } catch (err: unknown) {
      const code =
        (err as { error?: { code?: string } })?.error?.code ??
        (err as { code?: string })?.code;
      if (code === 'NOT_FOUND') {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Project not found',
        });
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a project member',
      });
    }
  }

  /** BFS to detect cycle if we add edge (taskId -> dependsOnId). */
  async wouldCreateCycle(
    taskId: string,
    dependsOnId: string,
  ): Promise<boolean> {
    if (taskId === dependsOnId) return true;
    const visited = new Set<string>();
    const queue: string[] = [dependsOnId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === taskId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      const deps = await this.depRepo.find({ where: { taskId: cur } });
      for (const d of deps) queue.push(d.dependsOnId);
    }
    return false;
  }
}

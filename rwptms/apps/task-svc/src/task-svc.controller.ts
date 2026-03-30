import { Controller, Inject } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import {
  Task,
  TaskComment,
  TaskDependency,
  TaskHistory,
  TaskAttachment,
} from './entities';
import type { TaskStatus } from './entities/task.entity';
import { TaskService } from './services/task.service';
import { TaskStateMachineService } from './services/task-state-machine.service';

type CreatePayload = {
  userId: string;
  orgId: string;
  projectId: string;
  columnId: string;
  title: string;
  description?: string;
  assigneeId?: string;
  priority?: string;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string;
  authRole?: string;
};

type UpdatePayload = CreatePayload & { id: string };

type ChangeStatusPayload = {
  userId: string;
  orgId: string;
  id: string;
  status: TaskStatus;
  /** JWT role (state machine) */
  role?: string;
  /** Same as role when sent from gateway; used for project access */
  authRole?: string;
};

type ReorderPayload = {
  userId: string;
  orgId: string;
  id: string;
  columnId: string;
  position: number;
  authRole?: string;
};

type IdPayload = {
  userId: string;
  orgId: string;
  id?: string;
  taskId?: string;
  authRole?: string;
};

type CommentPayload = IdPayload & { content?: string; commentId?: string };

type AttachmentPayload = IdPayload & {
  url?: string;
  filename?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  storagePath?: string;
};

type DependencyPayload = IdPayload & { dependsOnId?: string; depId?: string };

@Controller()
export class TaskSvcController {
  constructor(
    @InjectRepository(Task) private readonly taskRepo: Repository<Task>,
    @InjectRepository(TaskComment)
    private readonly commentRepo: Repository<TaskComment>,
    @InjectRepository(TaskDependency)
    private readonly depRepo: Repository<TaskDependency>,
    @InjectRepository(TaskHistory)
    private readonly historyRepo: Repository<TaskHistory>,
    @InjectRepository(TaskAttachment)
    private readonly attachmentRepo: Repository<TaskAttachment>,
    private readonly dataSource: DataSource,
    private readonly taskService: TaskService,
    private readonly stateMachine: TaskStateMachineService,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST)
  async list(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId?: string;
      assigneeId?: string;
      status?: string;
      priority?: string;
      page?: number;
      limit?: number;
      authRole?: string;
    },
  ) {
    if (!payload.projectId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'projectId is required',
      });
    }
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      payload.projectId,
      payload.authRole,
    );

    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const skip = (page - 1) * limit;

    const qb = this.taskRepo
      .createQueryBuilder('t')
      .where('t.project_id = :projectId', { projectId: payload.projectId })
      .andWhere('t.is_archived = false');

    if (payload.assigneeId !== undefined) {
      if (payload.assigneeId === '') qb.andWhere('t.assignee_id IS NULL');
      else
        qb.andWhere('t.assignee_id = :assigneeId', {
          assigneeId: payload.assigneeId,
        });
    }
    if (payload.status)
      qb.andWhere('t.status = :status', { status: payload.status });
    if (payload.priority)
      qb.andWhere('t.priority = :priority', { priority: payload.priority });

    const [tasks, total] = await qb
      .orderBy('t.column_id')
      .addOrderBy('t.position', 'ASC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data: tasks,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.CREATE)
  async create(@Payload() payload: CreatePayload) {
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      payload.projectId,
      payload.authRole,
    );

    const status = await this.taskService.resolveStatusFromColumnId(
      payload.projectId,
      payload.columnId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    const maxPos = await this.taskRepo
      .createQueryBuilder('t')
      .select('COALESCE(MAX(t.position), 0)', 'max')
      .where('t.column_id = :columnId', { columnId: payload.columnId })
      .getRawOne<{ max: string }>();
    const position = Number(maxPos?.max ?? 0) + 1;

    const task = await this.taskRepo.save(
      this.taskRepo.create({
        projectId: payload.projectId,
        columnId: payload.columnId,
        parentTaskId: payload.parentTaskId ?? null,
        title: payload.title.trim(),
        description: payload.description ?? null,
        assigneeId: payload.assigneeId ?? null,
        createdBy: payload.userId,
        status,
        priority:
          (payload.priority as 'critical' | 'high' | 'medium' | 'low') ??
          'medium',
        dueDate: payload.dueDate ?? null,
        estimatedHours:
          payload.estimatedHours != null
            ? String(payload.estimatedHours)
            : null,
        actualHours: '0',
        position,
        tags: payload.tags ?? [],
        completedAt: status === 'done' ? new Date() : null,
        isArchived: false,
      }),
    );

    await this.taskService.recordHistory(
      task.id,
      payload.userId,
      'status',
      null,
      status,
    );
    this.emit('task.created', {
      taskId: task.id,
      projectId: task.projectId,
      assigneeId: task.assigneeId,
      createdBy: payload.userId,
      orgId: payload.orgId,
    });
    return task;
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_BY_ID)
  async getById(
    @Payload() payload: {
      userId: string;
      orgId: string;
      id: string;
      authRole?: string;
    },
  ) {
    const task = await this.taskService.findOneOrThrow(payload.id);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const [comments, attachments, history, dependencies] = await Promise.all([
      this.commentRepo.find({
        where: { taskId: payload.id },
        order: { createdAt: 'ASC' },
      }),
      this.attachmentRepo.find({
        where: { taskId: payload.id },
        order: { createdAt: 'ASC' },
      }),
      this.historyRepo.find({
        where: { taskId: payload.id },
        order: { changedAt: 'DESC' },
      }),
      this.depRepo.find({ where: { taskId: payload.id } }),
    ]);

    return {
      ...task,
      comments,
      attachments,
      history,
      dependencies,
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.UPDATE)
  async update(@Payload() payload: UpdatePayload) {
    const task = await this.taskService.findOneOrThrow(payload.id);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const updates: Partial<Task> = {};
    const fields: Array<[keyof Task, string]> = [
      ['title', 'title'],
      ['description', 'description'],
      ['assigneeId', 'assigneeId'],
      ['priority', 'priority'],
      ['dueDate', 'dueDate'],
      ['estimatedHours', 'estimatedHours'],
      ['tags', 'tags'],
      ['parentTaskId', 'parentTaskId'],
    ];

    for (const [entityKey, payloadKey] of fields) {
      const val = (payload as Record<string, unknown>)[payloadKey];
      if (val === undefined) continue;
      const oldVal = task[entityKey];
      const newVal =
        entityKey === 'estimatedHours' && val != null
          ? String(val)
          : entityKey === 'tags'
            ? Array.isArray(val)
              ? val
              : task.tags
            : val;
      if (oldVal === newVal) continue;
      (updates as Record<string, unknown>)[entityKey] = newVal;
      await this.taskService.recordHistory(
        task.id,
        payload.userId,
        payloadKey,
        oldVal != null ? String(oldVal) : null,
        newVal != null ? String(newVal) : null,
      );
    }

    if (Object.keys(updates).length > 0) {
      await this.taskRepo.update(payload.id, updates);
      if (updates.assigneeId !== undefined) {
        this.emit('task.assigned', {
          taskId: task.id,
          assigneeId: updates.assigneeId,
          orgId: payload.orgId,
          projectId: task.projectId,
          assignedBy: payload.userId,
        });
      }
      this.emit('task.updated', { taskId: task.id, orgId: payload.orgId });
    }

    return this.taskService.findOneOrThrow(payload.id);
  }

  @MessagePattern(NATS_PATTERNS.TASK.CHANGE_STATUS)
  async changeStatus(@Payload() payload: ChangeStatusPayload) {
    const task = await this.taskService.findOneOrThrow(payload.id);
    const authRole = payload.authRole ?? payload.role;
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      authRole,
    );

    const from = task.status;
    const to = payload.status;

    this.stateMachine.validateTransition(
      from,
      to,
      payload.role,
      payload.userId,
      task,
    );

    await this.dataSource.transaction(async (manager) => {
      const taskRepo = manager.getRepository(Task);
      const historyRepo = manager.getRepository(TaskHistory);
      let newColumnId = task.columnId;
      if (to !== 'cancelled') {
        newColumnId = await this.taskService.resolveColumnIdForStatus(
          task.projectId,
          to,
          payload.userId,
          payload.orgId,
          authRole,
        );
      }

      const updatePayload: Partial<Task> = {
        status: to,
        columnId: newColumnId,
      };
      if (to === 'done') {
        updatePayload.completedAt = new Date();
      }
      await taskRepo.update(payload.id, updatePayload);
      await historyRepo.insert({
        taskId: payload.id,
        changedBy: payload.userId,
        fieldName: 'status',
        oldValue: from,
        newValue: to,
      });

      const event = this.statusToEvent(from, to);
      if (event)
        this.emit(event, {
          taskId: payload.id,
          userId: payload.userId,
          projectId: task.projectId,
        });
    });

    return this.taskService.findOneOrThrow(payload.id);
  }

  private statusToEvent(from: TaskStatus, to: TaskStatus): string | null {
    if (to === 'cancelled') return 'task.cancelled';
    if (from === 'todo' && to === 'in_progress') return 'task.started';
    if (from === 'in_progress' && to === 'review') return 'task.in_review';
    if (to === 'done') return 'task.completed';
    if (from === 'review' && to === 'in_progress') return 'task.rejected';
    if (from === 'done' && to === 'in_progress') return 'task.reopened';
    return null;
  }

  @MessagePattern(NATS_PATTERNS.TASK.REORDER)
  async reorder(@Payload() payload: ReorderPayload) {
    const task = await this.taskService.findOneOrThrow(payload.id);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    let eventToEmit: string | null = null;

    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Task);
      const current = await repo.findOne({ where: { id: payload.id } });
      if (!current) return;
      const sameColumn = current.columnId === payload.columnId;
      const targetPosition = Math.max(0, payload.position);

      if (sameColumn) {
        const from = current.position;
        if (from === targetPosition) return;
        const tasks = await repo.find({
          where: { columnId: payload.columnId },
          order: { position: 'ASC' },
        });
        const idx = tasks.findIndex((t) => t.id === payload.id);
        if (idx < 0) return;
        const reordered = tasks.filter((t) => t.id !== payload.id);
        reordered.splice(targetPosition, 0, current);
        for (let i = 0; i < reordered.length; i++) {
          await repo.update(reordered[i].id, { position: i });
        }
      } else {
        const oldColTasks = await repo.find({
          where: { columnId: current.columnId },
          order: { position: 'ASC' },
        });
        const newColTasks = await repo.find({
          where: { columnId: payload.columnId },
          order: { position: 'ASC' },
        });
        for (let i = current.position + 1; i < oldColTasks.length; i++) {
          await repo.update(oldColTasks[i].id, { position: i - 1 });
        }
        const toShift = newColTasks
          .filter((t) => t.position >= targetPosition)
          .sort((a, b) => b.position - a.position);
        for (const t of toShift) {
          await repo.update(t.id, { position: t.position + 1 });
        }
        await repo.update(payload.id, {
          columnId: payload.columnId,
          position: targetPosition,
        });

        const newStatus = await this.taskService.resolveStatusFromColumnId(
          task.projectId,
          payload.columnId,
          payload.userId,
          payload.orgId,
          payload.authRole,
        );
        const updatePayload: Partial<Task> = { status: newStatus };
        if (newStatus === 'done')
          (updatePayload as Task).completedAt = new Date();
        await repo.update(payload.id, updatePayload);

        const historyRepo = manager.getRepository(TaskHistory);
        await historyRepo.insert({
          taskId: payload.id,
          changedBy: payload.userId,
          fieldName: 'status',
          oldValue: current.status,
          newValue: newStatus,
        });
        eventToEmit = this.statusToEvent(current.status, newStatus);
      }
    });

    if (eventToEmit) {
      this.emit(eventToEmit, {
        taskId: payload.id,
        userId: payload.userId,
        projectId: task.projectId,
        orgId: payload.orgId,
      });
    }

    return this.taskService.findOneOrThrow(payload.id);
  }

  @MessagePattern(NATS_PATTERNS.TASK.ARCHIVE)
  async archive(@Payload() payload: IdPayload) {
    const id = payload.id ?? payload.taskId;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const task = await this.taskService.findOneOrThrow(id);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    await this.taskRepo.update(id, { isArchived: true });
    this.emit('time.close_open_sessions', { taskId: id });
    return this.taskService.findOneOrThrow(id);
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_COMMENT)
  async addComment(@Payload() payload: CommentPayload) {
    const taskId = payload.taskId ?? payload.id;
    if (!taskId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const content = payload.content?.trim();
    if (!content)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Content required',
      });
    const comment = await this.commentRepo.save(
      this.commentRepo.create({
        taskId,
        userId: payload.userId,
        content,
      }),
    );
    this.emit('task.comment_added', {
      taskId,
      commentId: comment.id,
      userId: payload.userId,
    });
    return comment;
  }

  @MessagePattern(NATS_PATTERNS.TASK.UPDATE_COMMENT)
  async updateComment(@Payload() payload: CommentPayload) {
    const taskId = payload.taskId ?? payload.id;
    const commentId = payload.commentId;
    if (!taskId || !commentId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and comment id required',
      });
    if (!payload.content)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Content required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const comment = await this.commentRepo.findOne({
      where: { id: commentId, taskId },
    });
    if (!comment)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Comment not found',
      });
    if (comment.userId !== payload.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the comment author can edit',
      });
    }
    comment.content = payload.content.trim();
    comment.isEdited = true;
    await this.commentRepo.save(comment);
    return comment;
  }

  @MessagePattern(NATS_PATTERNS.TASK.DELETE_COMMENT)
  async deleteComment(
    @Payload()
    payload: DependencyPayload & { commentId?: string; role?: string },
  ) {
    const taskId = payload.taskId ?? payload.id;
    const commentId = payload.commentId ?? payload.depId;
    if (!taskId || !commentId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and comment id required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const comment = await this.commentRepo.findOne({
      where: { id: commentId, taskId },
    });
    if (!comment)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Comment not found',
      });
    const isOwner = comment.userId === payload.userId;
    const jwtRole = payload.authRole ?? payload.role;
    const isManager =
      jwtRole != null &&
      ['manager', 'org_admin', 'super_admin'].includes(String(jwtRole));
    if (!isOwner && !isManager) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only author or manager can delete comment',
      });
    }
    await this.commentRepo.remove(comment);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.UPLOAD_ATTACHMENT)
  async uploadAttachment(@Payload() payload: AttachmentPayload) {
    const taskId = payload.taskId ?? payload.id;
    if (!taskId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const fileName = payload.fileName ?? payload.filename ?? 'file';
    const storagePath = payload.storagePath ?? payload.url ?? '';
    const fileSize = payload.fileSize ?? 0;
    const fileType = payload.fileType ?? null;

    const attachment = await this.attachmentRepo.save(
      this.attachmentRepo.create({
        taskId,
        uploadedBy: payload.userId,
        fileName,
        fileSize: String(fileSize),
        fileType,
        storagePath,
      }),
    );
    return attachment;
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_ATTACHMENT)
  async getAttachment(@Payload() payload: IdPayload & { attachId?: string }) {
    const taskId = payload.taskId ?? payload.id;
    const attachId = payload.attachId;
    if (!taskId || !attachId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and attachId required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const attachment = await this.attachmentRepo.findOne({
      where: { id: attachId, taskId },
    });
    if (!attachment)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Attachment not found',
      });
    return attachment;
  }

  @MessagePattern(NATS_PATTERNS.TASK.DELETE_ATTACHMENT)
  async deleteAttachment(
    @Payload() payload: IdPayload & { attachId?: string },
  ) {
    const taskId = payload.taskId ?? payload.id;
    const attachId = payload.attachId;
    if (!taskId || !attachId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and attachId required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const attachment = await this.attachmentRepo.findOne({
      where: { id: attachId, taskId },
    });
    if (!attachment)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Attachment not found',
      });
    await this.attachmentRepo.remove(attachment);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_HISTORY)
  async getHistory(@Payload() payload: IdPayload) {
    const taskId = payload.taskId ?? payload.id;
    if (!taskId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    return this.historyRepo.find({
      where: { taskId },
      order: { changedAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_DEPENDENCY)
  async addDependency(@Payload() payload: DependencyPayload) {
    const taskId = payload.taskId ?? payload.id;
    const dependsOnId = payload.dependsOnId;
    if (!taskId || !dependsOnId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and dependsOnId required',
      });
    if (taskId === dependsOnId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task cannot depend on itself',
      });

    try {
      const task = await this.taskService.findOneOrThrow(taskId);
      await this.taskService.assertProjectMembership(
        payload.userId,
        payload.orgId,
        task.projectId,
        payload.authRole,
      );
      const other = await this.taskRepo.findOne({ where: { id: dependsOnId } });
      if (!other)
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Depends-on task not found',
        });
      if (other.projectId !== task.projectId)
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Dependency must be in same project',
        });

      const cycle = await this.taskService.wouldCreateCycle(taskId, dependsOnId);
      if (cycle)
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Circular dependency',
        });

      const existing = await this.depRepo.findOne({
        where: { taskId, dependsOnId },
      });
      if (existing)
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Dependency already exists',
        });

      const dep = await this.depRepo.save(
        this.depRepo.create({ taskId, dependsOnId }),
      );
      // Plain object — avoids any ORM / circular-ref issues over NATS JSON encoding.
      return {
        id: dep.id,
        taskId: dep.taskId,
        dependsOnId: dep.dependsOnId,
        createdAt: dep.createdAt,
      };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      if (e instanceof QueryFailedError) {
        const pg = e.driverError as { code?: string; detail?: string } | undefined;
        if (pg?.code === '23505') {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Dependency already exists',
          });
        }
        if (pg?.code === '23503') {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Invalid task reference',
          });
        }
        if (pg?.code === '23514') {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Invalid dependency',
          });
        }
      }
      throw e;
    }
  }

  @MessagePattern(NATS_PATTERNS.TASK.DELETE_DEPENDENCY)
  async deleteDependency(@Payload() payload: DependencyPayload) {
    const taskId = payload.taskId ?? payload.id;
    const depId = payload.depId;
    if (!taskId || !depId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id and depId required',
      });
    const task = await this.taskService.findOneOrThrow(taskId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      task.projectId,
      payload.authRole,
    );

    const dep = await this.depRepo.findOne({ where: { id: depId, taskId } });
    if (!dep)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Dependency not found',
      });
    await this.depRepo.remove(dep);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST_FOR_KANBAN)
  async listForKanban(@Payload() payload: { projectId: string }) {
    const tasks = await this.taskRepo.find({
      where: { projectId: payload.projectId, isArchived: false },
      order: { columnId: 'ASC', position: 'ASC' },
    });
    return tasks.map((t) => ({
      id: t.id,
      columnId: t.columnId,
      position: t.position,
      title: t.title,
      priority: t.priority,
      dueDate: t.dueDate,
      estimatedHours: t.estimatedHours,
      actualHours: t.actualHours,
      status: t.status,
      assignee: t.assigneeId,
    }));
  }

  @MessagePattern(NATS_PATTERNS.TASK.PROJECT_STATUS_COUNTS)
  async projectStatusCounts(@Payload() payload: { projectId: string }) {
    const rows = await this.taskRepo
      .createQueryBuilder('t')
      .select('t.status', 'status')
      .addSelect('COUNT(*)', 'cnt')
      .where('t.project_id = :projectId', { projectId: payload.projectId })
      .andWhere('t.is_archived = false')
      .groupBy('t.status')
      .getRawMany<{ status: string; cnt: string }>();

    const counts = {
      todoCount: 0,
      inProgressCount: 0,
      reviewCount: 0,
      doneCount: 0,
    };
    for (const r of rows) {
      if (r.status === 'todo') counts.todoCount = Number(r.cnt);
      else if (r.status === 'in_progress')
        counts.inProgressCount = Number(r.cnt);
      else if (r.status === 'review') counts.reviewCount = Number(r.cnt);
      else if (r.status === 'done') counts.doneCount = Number(r.cnt);
    }
    return counts;
  }

  @MessagePattern(NATS_PATTERNS.TASK.COUNT_BY_COLUMN)
  async countByColumn(@Payload() payload: { columnId: string }) {
    const result = await this.taskRepo.count({
      where: { columnId: payload.columnId },
    });
    return { count: result };
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_STATS_FOR_USER)
  async getStatsForUser(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: payload.userId,
        orgId: payload.orgId,
        page: 1,
        limit: 500,
      }),
    ).catch(() => ({ data: [] as { id: string }[] }));
    const projectIds = Array.isArray((res as { data?: { id: string }[] }).data)
      ? (res as { data: { id: string }[] }).data.map((p) => p.id)
      : [];
    if (projectIds.length === 0) {
      return {
        tasksStarted: 0,
        tasksCompleted: 0,
        tasksOverdue: 0,
        estimatedHours: 0,
        actualHours: 0,
      };
    }
    const qb = this.taskRepo
      .createQueryBuilder('t')
      .where('t.assignee_id = :userId', { userId: payload.userId })
      .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('t.is_archived = false');
    const startDate = payload.startDate;
    const endDate = payload.endDate;
    const tasksStarted =
      startDate && endDate
        ? await qb
            .clone()
            .andWhere('t.created_at::date >= :start', { start: startDate })
            .andWhere('t.created_at::date <= :end', { end: endDate })
            .getCount()
        : await qb.clone().getCount();
    const tasksCompleted =
      startDate && endDate
        ? await this.taskRepo
            .createQueryBuilder('t')
            .where('t.assignee_id = :userId', { userId: payload.userId })
            .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
            .andWhere('t.is_archived = false')
            .andWhere('t.status = :done', { done: 'done' })
            .andWhere('t.completed_at IS NOT NULL')
            .andWhere('t.completed_at::date >= :start', { start: startDate })
            .andWhere('t.completed_at::date <= :end', { end: endDate })
            .getCount()
        : await this.taskRepo
            .createQueryBuilder('t')
            .where('t.assignee_id = :userId', { userId: payload.userId })
            .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
            .andWhere('t.is_archived = false')
            .andWhere('t.status = :done', { done: 'done' })
            .getCount();
    const today = new Date().toISOString().slice(0, 10);
    const tasksOverdue = await this.taskRepo
      .createQueryBuilder('t')
      .where('t.assignee_id = :userId', { userId: payload.userId })
      .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('t.is_archived = false')
      .andWhere('t.due_date < :today', { today })
      .andWhere('t.status NOT IN (:...statuses)', {
        statuses: ['done', 'cancelled'],
      })
      .getCount();
    const sums = await this.taskRepo
      .createQueryBuilder('t')
      .select('COALESCE(SUM(CAST(t.estimated_hours AS DECIMAL)), 0)', 'est')
      .addSelect('COALESCE(SUM(CAST(t.actual_hours AS DECIMAL)), 0)', 'act')
      .where('t.assignee_id = :userId', { userId: payload.userId })
      .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('t.is_archived = false');
    if (startDate && endDate) {
      sums
        .andWhere('t.created_at::date >= :start', { start: startDate })
        .andWhere('t.created_at::date <= :end', { end: endDate });
    }
    const row = await sums.getRawOne<{ est: string; act: string }>();
    return {
      tasksStarted,
      tasksCompleted,
      tasksOverdue,
      estimatedHours: parseFloat(row?.est ?? '0') || 0,
      actualHours: parseFloat(row?.act ?? '0') || 0,
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_TASK_PERFORMANCE_FOR_PERIOD)
  async getTaskPerformanceForPeriod(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      startDate: string;
      endDate: string;
    },
  ) {
    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: payload.userId,
        orgId: payload.orgId,
        page: 1,
        limit: 500,
      }),
    ).catch(() => ({ data: [] as { id: string }[] }));
    const projectIds = Array.isArray((res as { data?: { id: string }[] }).data)
      ? (res as { data: { id: string }[] }).data.map((p) => p.id)
      : [];
    if (projectIds.length === 0) {
      return [];
    }
    const tasks = await this.taskRepo
      .createQueryBuilder('t')
      .where('t.assignee_id = :userId', { userId: payload.userId })
      .andWhere('t.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('t.is_archived = false')
      .andWhere(
        '(t.completed_at IS NOT NULL AND t.completed_at::date BETWEEN :rstart AND :rend) OR (t.updated_at::date BETWEEN :rstart AND :rend) OR (t.created_at::date BETWEEN :rstart AND :rend)',
        {
          rstart: payload.startDate,
          rend: payload.endDate,
        },
      )
      .orderBy('t.updated_at', 'DESC')
      .getMany();

    return tasks.map((task) => {
      const est = parseFloat(task.estimatedHours ?? '0') || 0;
      const act = parseFloat(task.actualHours ?? '0') || 0;
      let efficiencyPct: number | null = null;
      if (est > 0) {
        efficiencyPct = Math.min(100, Math.round((act / est) * 100));
      } else if (act > 0) {
        efficiencyPct = 100;
      }
      return {
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          projectId: task.projectId,
          columnId: task.columnId,
        },
        efficiencyPct,
      };
    });
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_OVERDUE_TASKS)
  async getOverdueTasks(
    @Payload() payload: { orgId: string; userId?: string },
  ) {
    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: payload.userId ?? payload.orgId,
        orgId: payload.orgId,
        page: 1,
        limit: 500,
      }),
    ).catch(() => ({ data: [] as { id: string }[] }));
    const projectIds = Array.isArray((res as { data?: { id: string }[] }).data)
      ? (res as { data: { id: string }[] }).data.map((p) => p.id)
      : [];
    if (projectIds.length === 0) return [];
    const today = new Date().toISOString().slice(0, 10);
    const tasks = await this.taskRepo
      .createQueryBuilder('t')
      .select('t.id', 'taskId')
      .addSelect('t.assignee_id', 'userId')
      .addSelect('t.project_id', 'projectId')
      .where('t.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('t.is_archived = false')
      .andWhere('t.due_date < :today', { today })
      .andWhere('t.status NOT IN (:...statuses)', {
        statuses: ['done', 'cancelled'],
      })
      .getRawMany<{
        taskId: string;
        userId: string | null;
        projectId: string;
      }>();
    return tasks.map((t) => ({
      taskId: t.taskId,
      userId: t.userId,
      projectId: t.projectId,
    }));
  }
}

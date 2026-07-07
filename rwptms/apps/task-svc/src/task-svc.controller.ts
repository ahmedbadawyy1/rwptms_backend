import { Controller, Inject } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  In,
  IsNull,
  QueryFailedError,
  QueryDeepPartialEntity,
  Repository,
} from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { getIsoDateRangeUtcBounds, NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { DateTime } from 'luxon';
import {
  Issue,
  IssueComment,
  IssueLink,
  IssueStatusHistory,
  IssueAttachment,
  IssueWatcher,
  Worklog,
} from './entities';
import type { IssueWorkflowStatus, IssueLinkType } from './constants/issue.enums';
import { TaskService } from './services/task.service';
import { IssueService } from './services/issue.service';
import { IssueActivityService } from './services/issue-activity.service';
import {
  assertLinkBusinessRules,
  normalizeIssueLink,
} from './services/issue-link.utils';
import { rankBetween } from './services/rank.utils';
import { TaskRecurrenceCron } from './task-recurrence.cron';

type CreatePayload = {
  userId: string;
  orgId: string;
  projectId: string;
  /** Defaults to first non-done column when omitted */
  columnId?: string;
  title: string;
  description?: string;
  assigneeId?: string;
  priority?: string;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string;
  issueType?: string;
  /** JP-074 — fix version / release id */
  versionId?: string | null;
  sprintId?: string | null;
  storyPoints?: number | null;
  authRole?: string;
};

type UpdatePayload = {
  userId: string;
  orgId: string;
  id: string;
  projectId?: string;
  title?: string;
  description?: string;
  assigneeId?: string | null;
  priority?: string;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string | null;
  issueType?: string;
  versionId?: string | null;
  sprintId?: string | null;
  storyPoints?: number | null;
  resolution?: string | null;
  authRole?: string;
  status?: IssueWorkflowStatus;
  role?: string;
};

type ChangeStatusPayload = {
  userId: string;
  orgId: string;
  id: string;
  status: IssueWorkflowStatus;
  resolution?: string | null;
  transitionNote?: string | null;
  role?: string;
  authRole?: string;
};

type ReorderPayload = {
  userId: string;
  orgId: string;
  id: string;
  columnId: string;
  position: number;
  expectedUpdatedAt?: string;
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
    @InjectRepository(Issue) private readonly issueRepo: Repository<Issue>,
    @InjectRepository(IssueComment)
    private readonly commentRepo: Repository<IssueComment>,
    @InjectRepository(IssueLink) private readonly linkRepo: Repository<IssueLink>,
    @InjectRepository(IssueStatusHistory)
    private readonly statusHistoryRepo: Repository<IssueStatusHistory>,
    @InjectRepository(IssueAttachment)
    private readonly attachmentRepo: Repository<IssueAttachment>,
    @InjectRepository(Worklog) private readonly worklogRepo: Repository<Worklog>,
    @InjectRepository(IssueWatcher)
    private readonly watcherRepo: Repository<IssueWatcher>,
    private readonly dataSource: DataSource,
    private readonly taskService: TaskService,
    private readonly issueService: IssueService,
    private readonly issueActivityService: IssueActivityService,
    private readonly recurrenceCron: TaskRecurrenceCron,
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
      archived?: boolean;
      assigneeId?: string;
      status?: string;
      priority?: string;
      /** Filter by sprint; omit for all */
      sprintId?: string;
      /** When true, only issues with sprint_id IS NULL (product backlog) */
      inBacklog?: boolean;
      /** Single label must be present in issue.labels */
      label?: string;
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

    const columns = await this.taskService.getColumnsForProject(
      payload.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const skip = (page - 1) * limit;

    const qb = this.issueRepo
      .createQueryBuilder('i')
      .where('i.project_id = :projectId', { projectId: payload.projectId });
    if (payload.archived === true) {
      qb.andWhere('i.deleted_at IS NOT NULL');
    } else {
      qb.andWhere('i.deleted_at IS NULL');
    }

    if (payload.assigneeId !== undefined) {
      if (payload.assigneeId === '') qb.andWhere('i.assignee_id IS NULL');
      else
        qb.andWhere('i.assignee_id = :assigneeId', {
          assigneeId: payload.assigneeId,
        });
    }
    if (payload.status)
      qb.andWhere('i.status = :status', { status: payload.status });
    if (payload.priority)
      qb.andWhere('i.priority = :priority', { priority: payload.priority });
    if (payload.inBacklog === true) {
      qb.andWhere('i.sprint_id IS NULL');
    } else if (payload.sprintId) {
      qb.andWhere('i.sprint_id = :sprintId', { sprintId: payload.sprintId });
    }
    if (payload.label?.trim()) {
      qb.andWhere(':lbl = ANY(i.labels)', { lbl: payload.label.trim() });
    }

    const [issues, total] = await qb
      .orderBy('i.rank', 'ASC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data: issues.map((i) => this.issueService.toTaskLike(i, columns)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** project-svc automation cron — no end-user JWT; scoped by project + org */
  @MessagePattern(NATS_PATTERNS.TASK.AUTOMATION_CANDIDATES)
  async automationCandidates(
    @Payload()
    payload: {
      projectId: string;
      orgId: string;
      dueOn?: string;
      kind: 'due_tomorrow' | 'overdue';
    },
  ) {
    const qb = this.issueRepo
      .createQueryBuilder('i')
      .where('i.project_id = :projectId', { projectId: payload.projectId })
      .andWhere('i.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('i.deleted_at IS NULL')
      .andWhere("i.status NOT IN ('done', 'cancelled')");

    if (payload.kind === 'due_tomorrow' && payload.dueOn) {
      qb.andWhere('i.due_date = :dueOn', { dueOn: payload.dueOn });
    } else if (payload.kind === 'overdue') {
      qb.andWhere('i.due_date IS NOT NULL').andWhere(
        'i.due_date < CURRENT_DATE',
      );
    }

    const rows = await qb.select(['i.id']).getMany();
    return { issues: rows.map((r) => ({ id: r.id })) };
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST_EPICS)
  async listEpics(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      payload.projectId,
      payload.authRole,
    );
    const data = await this.issueService.listEpicsForProject(payload.projectId);
    return { data, meta: { total: data.length } };
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST_ISSUE_ACTIVITY)
  async listIssueActivity(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      issueId: string;
      limit?: number;
      offset?: number;
      authRole?: string;
    },
  ) {
    const issue = await this.taskService.findOneOrThrow(payload.issueId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    const { rows, total } = await this.issueActivityService.listForIssue(
      payload.issueId,
      payload.limit,
      payload.offset,
    );
    return { data: rows, meta: { total } };
  }

  @MessagePattern(NATS_PATTERNS.TASK.SPRINT_COMPLETE_RESOLVE)
  async sprintCompleteResolve(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      sprintId: string;
      strategy: 'backlog' | 'next_sprint' | 'keep';
      nextSprintId?: string | null;
      authRole?: string;
    },
  ) {
    return this.issueService.resolveSprintIncompleteIssues({
      sprintId: payload.sprintId,
      projectId: payload.projectId,
      orgId: payload.orgId,
      userId: payload.userId,
      strategy: payload.strategy,
      nextSprintId: payload.nextSprintId,
      authRole: payload.authRole,
    });
  }

  @MessagePattern(NATS_PATTERNS.TASK.CREATE)
  async create(@Payload() payload: CreatePayload) {
    const issue = await this.issueService.createIssue(payload);
    const columns = await this.taskService.getColumnsForProject(
      payload.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(issue, columns);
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
    const issue = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    const board = await this.taskService.getBoardForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    const [comments, attachments, history, links] = await Promise.all([
      this.commentRepo.find({
        where: { issueId: payload.id },
        order: { createdAt: 'ASC' },
      }),
      this.attachmentRepo.find({
        where: { issueId: payload.id },
        order: { createdAt: 'ASC' },
      }),
      this.statusHistoryRepo.find({
        where: { issueId: payload.id },
        order: { changedAt: 'DESC' },
      }),
      this.linkRepo.find({
        where: { targetId: payload.id, linkType: 'blocks' },
      }),
    ]);

    const dependencies = links.map((l) => ({
      id: l.id,
      taskId: l.targetId,
      dependsOnId: l.sourceId,
      createdAt: l.createdAt,
    }));

    return {
      ...this.issueService.toTaskLike(issue, columns),
      comments: comments.map((c) => ({
        ...c,
        taskId: c.issueId,
      })),
      attachments: attachments.map((a) => ({
        ...a,
        taskId: a.issueId,
        uploadedBy: a.userId,
      })),
      history,
      dependencies,
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.UPDATE)
  async update(@Payload() payload: UpdatePayload) {
    const existing = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    const issue = await this.issueService.updateIssue({
      ...payload,
      projectId: existing.projectId,
      role: payload.role,
    });
    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(issue, columns);
  }

  @MessagePattern(NATS_PATTERNS.TASK.CHANGE_STATUS)
  async changeStatus(@Payload() payload: ChangeStatusPayload) {
    const authRole = payload.authRole ?? payload.role;
    const before = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    await this.issueService.transitionIssue(
      payload.id,
      payload.status,
      payload.userId,
      payload.orgId,
      payload.role,
      authRole,
      payload.resolution,
      payload.transitionNote,
    );
    this.issueService.emitTransitionSideEffects(
      before.status as IssueWorkflowStatus,
      payload.status,
      {
        issueId: payload.id,
        userId: payload.userId,
        projectId: before.projectId,
        orgId: payload.orgId,
      },
    );
    const columns = await this.taskService.getColumnsForProject(
      before.projectId,
      payload.userId,
      payload.orgId,
      authRole,
    );
    return this.issueService.toTaskLike(
      await this.taskService.findOneOrThrow(payload.id, payload.orgId),
      columns,
    );
  }

  // Subject literal matches NATS_PATTERNS.TASK.REORDER (avoids BAD_SUBJECT if dist/libs/shared is stale).
  @MessagePattern('task.reorder')
  async reorder(@Payload() payload: ReorderPayload) {
    const issue = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    if (payload.expectedUpdatedAt) {
      const actual = issue.updatedAt?.toISOString?.();
      if (actual && actual !== payload.expectedUpdatedAt) {
        throw new RpcException({
          code: 'CONFLICT',
          message: 'Issue was updated by another user. Refresh and retry.',
        });
      }
    }
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.taskService.assertProjectCapability(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
      'issue:reorder',
    );
    await this.issueService.assertIssueNotInCompletedSprint(
      issue,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    const board = await this.taskService.getBoardForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    const colOf = (i: Issue) =>
      this.taskService.columnIdForIssueStatusString(i.status, columns);

    const transitionHolder: {
      value: {
        from: IssueWorkflowStatus;
        to: IssueWorkflowStatus;
      } | null;
    } = { value: null };

    await this.dataSource.transaction(async (manager) => {
      const issueRepo = manager.getRepository(Issue);
      const current = await issueRepo.findOne({
        where: { id: payload.id, organizationId: payload.orgId },
      });
      if (!current) return;

      const all = await issueRepo.find({
        where: { projectId: current.projectId, deletedAt: IsNull() },
        order: { rank: 'ASC' },
      });

      const fromCol = colOf(current);
      const targetCol = payload.columnId;
      /** 0-based insert index in the column list (RBD-style: index in list after removing the dragged item). */
      const rawPos = Number(payload.position);
      let targetPosition = Number.isFinite(rawPos)
        ? Math.max(0, Math.floor(rawPos))
        : 0;

      if (!fromCol || !targetCol) return;
      if (fromCol !== targetCol) {
        const limits = board?.wipLimits ?? null;
        const targetName = String(
          columns.find((c) => c.id === targetCol)?.name ?? '',
        );
        const rawLimit =
          (limits &&
            (limits[targetCol] ??
              limits[String(targetCol)] ??
              limits[targetName] ??
              null)) ??
          null;
        const parsedLimit = Number(rawLimit);
        if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
          const targetCount = all.filter((i) => colOf(i) === targetCol).length;
          if (targetCount >= parsedLimit) {
            throw new RpcException({
              code: 'VALIDATION_ERROR',
              message: `WIP limit exceeded for target column (${parsedLimit})`,
            });
          }
        }
      }

      if (fromCol === targetCol) {
        const inCol = all
          .filter((i) => colOf(i) === fromCol)
          .sort((a, b) => String(a.rank).localeCompare(String(b.rank)));
        const idx = inCol.findIndex((i) => i.id === payload.id);
        if (idx < 0) return;
        const reordered = inCol.filter((i) => i.id !== payload.id);
        targetPosition = Math.min(targetPosition, reordered.length);
        if (idx === targetPosition) return;
        const left = targetPosition > 0 ? reordered[targetPosition - 1].rank : null;
        const right =
          targetPosition < reordered.length ? reordered[targetPosition].rank : null;
        await issueRepo.update(payload.id, {
          rank: rankBetween(left ? String(left) : null, right ? String(right) : null),
        });
      } else {
        const targetColumn = columns.find((c) => c.id === targetCol) as
          | (typeof columns)[number] & { mappedStatusIds?: string[] }
          | undefined;
        if (!targetColumn) {
          throw new RpcException({
            code: 'NOT_FOUND',
            message: 'Target column not found',
          });
        }
        const mappedStatusIds = targetColumn.mappedStatusIds ?? [];
        if (mappedStatusIds.length === 0) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message:
              'Target column is not mapped to any workflow status. Update board column mapping first.',
          });
        }
        const wf1 = await this.taskService.getWorkflowForProject(
          payload.userId,
          payload.orgId,
          issue.projectId,
          payload.authRole,
        );
        const wf2 = await this.taskService.getWorkflowV2ForProject(
          payload.userId,
          payload.orgId,
          issue.projectId,
          payload.authRole,
        );
        if (!wf2?.statuses?.length) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message:
              'Workflow V2 is required for mapped columns. Please update board/workflow configuration.',
          });
        }
        const statusById = new Map(
          wf2.statuses.map((s) => [String(s.id), String(s.key).toLowerCase()]),
        );
        const mappedStatuses = mappedStatusIds
          .map((sid) => statusById.get(String(sid)))
          .filter(
            (s): s is IssueWorkflowStatus =>
              !!s &&
              [
                'backlog',
                'todo',
                'in_progress',
                'review',
                'done',
                'cancelled',
              ].includes(s),
          );
        if (mappedStatuses.length === 0) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message:
              'Target column mapping references unknown statuses. Update board/workflow mapping.',
          });
        }
        const from = String(current.status).toLowerCase();
        const allowed = new Set(
          (wf1.transitions?.[from] ?? []).map((t) => String(t).toLowerCase()),
        );
        let newStatus =
          mappedStatuses.find((s) => s === from) ??
          mappedStatuses.find((s) => allowed.has(String(s).toLowerCase())) ??
          mappedStatuses[0];
        const allowedTransitions = (wf1.transitions?.[from] ?? []).map((s) =>
          String(s).toLowerCase(),
        );
        if (!allowedTransitions.includes(String(newStatus).toLowerCase())) {
          const allowedToTarget = allowedTransitions.filter((status) => {
            try {
              return (
                this.taskService.resolveColumnIdForStatusWithColumns(
                  status as IssueWorkflowStatus,
                  columns,
                ) === targetCol
              );
            } catch {
              return false;
            }
          }) as IssueWorkflowStatus[];
          if (allowedToTarget.length > 0) {
            newStatus = allowedToTarget[0];
          }
        }
        // Board drag-and-drop is intentionally permissive: any column -> any column.
        // We still enforce membership/capability, completed-sprint lock, and WIP limit.
        const oldStatus = current.status as IssueWorkflowStatus;
        const updatePayload: Partial<Issue> = { status: newStatus };
        if (newStatus === 'done') {
          updatePayload.completedAt = new Date();
          if (!current.resolution) updatePayload.resolution = 'Done';
        } else if (oldStatus === 'done') {
          updatePayload.completedAt = null;
          updatePayload.resolution = null;
        }

        await issueRepo.update(
          payload.id,
          updatePayload as QueryDeepPartialEntity<Issue>,
        );
        if (String(oldStatus) !== String(newStatus)) {
          await this.taskService.recordStatusChangeTx(
            manager,
            payload.id,
            payload.userId,
            String(oldStatus),
            String(newStatus),
          );
          transitionHolder.value = {
            from: oldStatus,
            to: newStatus,
          };
        }

        const newColIssues = all
          .filter(
            (i) =>
              colOf(i) === targetCol &&
              i.id !== payload.id,
          )
          .sort((a, b) => String(a.rank).localeCompare(String(b.rank)));
        targetPosition = Math.min(targetPosition, newColIssues.length);
        const left =
          targetPosition > 0 ? newColIssues[targetPosition - 1].rank : null;
        const right =
          targetPosition < newColIssues.length
            ? newColIssues[targetPosition].rank
            : null;
        await issueRepo.update(payload.id, {
          ...(updatePayload as QueryDeepPartialEntity<Issue>),
          rank: rankBetween(left ? String(left) : null, right ? String(right) : null),
        });
      }
    });

    if (transitionHolder.value) {
      this.issueService.emitTransitionSideEffects(
        transitionHolder.value.from,
        transitionHolder.value.to,
        {
          issueId: payload.id,
          userId: payload.userId,
          projectId: issue.projectId,
          orgId: payload.orgId,
        },
      );
    }

    return this.issueService.toTaskLike(
      await this.taskService.findOneOrThrow(payload.id, payload.orgId),
      columns,
    );
  }

  @MessagePattern(NATS_PATTERNS.TASK.ARCHIVE)
  async archive(@Payload() payload: IdPayload) {
    const id = payload.id ?? payload.taskId;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.issueService.assertIssueDeleteCap(
      issue,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    await this.issueRepo.update(id, { deletedAt: new Date() });
    this.emit('issue.deleted', {
      issueId: id,
      projectId: issue.projectId,
      orgId: payload.orgId,
    });
    void this.issueActivityService.record(id, payload.userId, 'deleted', {
      key: issue.key,
    });
    this.emit('time.close_open_sessions', { taskId: id });
    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(
      await this.taskService.findOneOrThrow(id, payload.orgId),
      columns,
    );
  }

  @MessagePattern(NATS_PATTERNS.TASK.UNARCHIVE)
  async unarchive(@Payload() payload: IdPayload) {
    const id = payload.id ?? payload.taskId;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.issueService.assertIssueDeleteCap(
      issue,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    await this.issueRepo.update(id, { deletedAt: null });
    this.emit('issue.unarchived', {
      issueId: id,
      projectId: issue.projectId,
      orgId: payload.orgId,
    });
    void this.issueActivityService.record(id, payload.userId, 'unarchived', {
      key: issue.key,
    });
    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(
      await this.taskService.findOneOrThrow(id, payload.orgId),
      columns,
    );
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_COMMENT)
  async addComment(@Payload() payload: CommentPayload) {
    const taskId = payload.taskId ?? payload.id;
    if (!taskId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Task id required',
      });
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.taskService.assertProjectCapability(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
      'comment:add',
    );

    const content = payload.content?.trim();
    if (!content)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Content required',
      });
    const comment = await this.commentRepo.save(
      this.commentRepo.create({
        issueId: taskId,
        userId: payload.userId,
        content,
      }),
    );
    this.emit('task.comment_added', {
      taskId,
      commentId: comment.id,
      userId: payload.userId,
    });
    this.emit('issue.commented', {
      issueId: taskId,
      projectId: issue.projectId,
      orgId: payload.orgId,
      commentId: comment.id,
      userId: payload.userId,
    });
    this.emit('issue.comment_added', {
      issueId: taskId,
      projectId: issue.projectId,
      orgId: payload.orgId,
      commentId: comment.id,
      userId: payload.userId,
      contentPreview: content.length > 500 ? content.slice(0, 500) : content,
    });
    this.emit('comment_added', {
      issueId: taskId,
      projectId: issue.projectId,
      orgId: payload.orgId,
      commentId: comment.id,
      userId: payload.userId,
    });
    void this.issueActivityService.record(taskId, payload.userId, 'comment_added', {
      commentId: comment.id,
    });
    return { ...comment, taskId: comment.issueId };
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const comment = await this.commentRepo.findOne({
      where: { id: commentId, issueId: taskId },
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
    return { ...comment, taskId: comment.issueId };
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const comment = await this.commentRepo.findOne({
      where: { id: commentId, issueId: taskId },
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const fileName = payload.fileName ?? payload.filename ?? 'file';
    const storagePath = payload.storagePath ?? payload.url ?? '';
    const fileSize = payload.fileSize ?? 0;
    const fileType = payload.fileType ?? null;

    const attachment = await this.attachmentRepo.save(
      this.attachmentRepo.create({
        issueId: taskId,
        userId: payload.userId,
        fileName,
        fileSize: String(fileSize),
        fileType,
        storagePath,
      }),
    );
    return {
      ...attachment,
      taskId: attachment.issueId,
      uploadedBy: attachment.userId,
    };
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const attachment = await this.attachmentRepo.findOne({
      where: { id: attachId, issueId: taskId },
    });
    if (!attachment)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Attachment not found',
      });
    return {
      ...attachment,
      taskId: attachment.issueId,
      uploadedBy: attachment.userId,
    };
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const attachment = await this.attachmentRepo.findOne({
      where: { id: attachId, issueId: taskId },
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    return this.statusHistoryRepo.find({
      where: { issueId: taskId },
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
      const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
      await this.taskService.assertProjectMembership(
        payload.userId,
        payload.orgId,
        issue.projectId,
        payload.authRole,
      );
      const other = await this.issueRepo.findOne({ where: { id: dependsOnId } });
      if (!other)
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Depends-on task not found',
        });
      if (other.projectId !== issue.projectId)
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

      const existing = await this.linkRepo.findOne({
        where: {
          targetId: taskId,
          sourceId: dependsOnId,
          linkType: 'blocks',
        },
      });
      if (existing)
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Dependency already exists',
        });

      const dep = await this.linkRepo.save(
        this.linkRepo.create({
          sourceId: dependsOnId,
          targetId: taskId,
          linkType: 'blocks',
          createdBy: payload.userId,
        }),
      );
      return {
        id: dep.id,
        taskId: dep.targetId,
        dependsOnId: dep.sourceId,
        createdAt: dep.createdAt,
      };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      if (e instanceof QueryFailedError) {
        const pg = e.driverError as { code?: string } | undefined;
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
    const issue = await this.taskService.findOneOrThrow(taskId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );

    const dep = await this.linkRepo.findOne({
      where: { id: depId, targetId: taskId, linkType: 'blocks' },
    });
    if (!dep)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Dependency not found',
      });
    await this.linkRepo.remove(dep);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST_FOR_KANBAN)
  async listForKanban(
    @Payload()
    payload: {
      orgId: string;
      projectId: string;
      callerService?: string;
      columns?: Array<{
        id: string;
        name: string;
        position: number;
        isDoneCol: boolean;
      }>;
    },
  ) {
    assertNatsInternalCaller(payload.callerService);
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const issues = await this.issueRepo.find({
      where: {
        projectId: payload.projectId,
        organizationId: payload.orgId,
        deletedAt: IsNull(),
      },
      order: { rank: 'ASC' },
    });
    const cols = payload.columns;
    if (!cols?.length) {
      return issues.map((i) => ({
        id: i.id,
        columnId: null,
        position: i.rank,
        title: i.title,
        priority: i.priority,
        dueDate: i.dueDate,
        estimatedHours: i.originalEst / 3600,
        actualHours: i.timeLogged / 3600,
        status: i.status,
        assignee: i.assigneeId,
      }));
    }
    return issues.map((i) => ({
      id: i.id,
      columnId:
        this.taskService.columnIdForIssueStatusString(i.status, cols) ??
        cols[0].id,
      position: i.rank,
      title: i.title,
      priority: i.priority,
      dueDate: i.dueDate,
      estimatedHours: i.originalEst / 3600,
      actualHours: i.timeLogged / 3600,
      status: i.status,
      assignee: i.assigneeId,
    }));
  }

  @MessagePattern(NATS_PATTERNS.TASK.PROJECT_STATUS_COUNTS)
  async projectStatusCounts(
    @Payload() payload: { orgId: string; projectId: string },
  ) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const rows = await this.issueRepo
      .createQueryBuilder('i')
      .select('i.status', 'status')
      .addSelect('COUNT(*)', 'cnt')
      .where('i.project_id = :projectId', { projectId: payload.projectId })
      .andWhere('i.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('i.deleted_at IS NULL')
      .groupBy('i.status')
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

  @MessagePattern(NATS_PATTERNS.TASK.PROJECT_PROGRESS_STATS)
  async projectProgressStats(
    @Payload() payload: { orgId: string; projectId: string },
  ) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const rows = await this.issueRepo
      .createQueryBuilder('i')
      .select('COUNT(*)', 'total')
      .addSelect(
        "SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END)",
        'done',
      )
      .addSelect(
        "SUM(CASE WHEN i.status = 'in_progress' THEN 1 ELSE 0 END)",
        'inProgress',
      )
      .addSelect(
        "SUM(CASE WHEN i.status = 'review' THEN 1 ELSE 0 END)",
        'review',
      )
      .addSelect(
        "SUM(CASE WHEN i.status = 'todo' THEN 1 ELSE 0 END)",
        'todo',
      )
      .addSelect(
        "SUM(CASE WHEN i.status = 'cancelled' THEN 1 ELSE 0 END)",
        'cancelled',
      )
      .addSelect(
        `SUM(
          CASE
            WHEN i.due_date IS NOT NULL
              AND i.due_date < CURRENT_DATE
              AND i.status NOT IN ('done', 'cancelled')
            THEN 1
            ELSE 0
          END
        )`,
        'overdue',
      )
      .where('i.project_id = :projectId', { projectId: payload.projectId })
      .andWhere('i.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('i.deleted_at IS NULL')
      .getRawOne<{
        total: string;
        done: string;
        inProgress: string;
        review: string;
        todo: string;
        cancelled: string;
        overdue: string;
      }>();

    return {
      totalCount: Number(rows?.total ?? 0),
      doneCount: Number(rows?.done ?? 0),
      inProgressCount: Number(rows?.inProgress ?? 0),
      reviewCount: Number(rows?.review ?? 0),
      todoCount: Number(rows?.todo ?? 0),
      cancelledCount: Number(rows?.cancelled ?? 0),
      overdueCount: Number(rows?.overdue ?? 0),
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.COUNT_BY_COLUMN)
  async countByColumn(
    @Payload()
    payload: {
      columnId: string;
      projectId: string;
      userId: string;
      orgId: string;
      authRole?: string;
    },
  ) {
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
    const result = await this.issueRepo.count({
      where: {
        projectId: payload.projectId,
        status: String(status),
        deletedAt: IsNull(),
      },
    });
    return { count: result };
  }

  @MessagePattern(NATS_PATTERNS.TASK.COUNT_OVERDUE_BY_PROJECT_IDS)
  async countOverdueByProjectIds(
    @Payload()
    payload: {
      orgId: string;
      projectIds: string[];
    },
  ) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const projectIds = Array.isArray(payload.projectIds)
      ? payload.projectIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
      : [];
    if (projectIds.length === 0) {
      return { overdueCount: 0 };
    }
    const overdueCount = await this.issueRepo
      .createQueryBuilder('i')
      .where('i.project_id IN (:...projectIds)', { projectIds })
      .andWhere('i.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('i.due_date IS NOT NULL')
      .andWhere('i.due_date < CURRENT_DATE')
      .andWhere("i.status NOT IN ('done', 'cancelled')")
      .getCount();

    return { overdueCount };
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
        completedStoryPoints: 0,
        expectedStoryPoints: 0,
      };
    }
    const qb = this.issueRepo
      .createQueryBuilder('i')
      .where('i.assignee_id = :userId', { userId: payload.userId })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL');
    const startDate = payload.startDate;
    const endDate = payload.endDate;
    const tasksStarted =
      startDate && endDate
        ? await qb
            .clone()
            .andWhere('i.created_at::date >= :start', { start: startDate })
            .andWhere('i.created_at::date <= :end', { end: endDate })
            .getCount()
        : await qb.clone().getCount();
    const tasksCompleted =
      startDate && endDate
        ? await this.issueRepo
            .createQueryBuilder('i')
            .where('i.assignee_id = :userId', { userId: payload.userId })
            .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
            .andWhere('i.deleted_at IS NULL')
            .andWhere('i.status = :done', { done: 'done' })
            .andWhere('i.completed_at IS NOT NULL')
            .andWhere('i.completed_at::date >= :start', { start: startDate })
            .andWhere('i.completed_at::date <= :end', { end: endDate })
            .getCount()
        : await this.issueRepo
            .createQueryBuilder('i')
            .where('i.assignee_id = :userId', { userId: payload.userId })
            .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
            .andWhere('i.deleted_at IS NULL')
            .andWhere('i.status = :done', { done: 'done' })
            .getCount();
    const today = new Date().toISOString().slice(0, 10);
    const tasksOverdue = await this.issueRepo
      .createQueryBuilder('i')
      .where('i.assignee_id = :userId', { userId: payload.userId })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('i.due_date < :today', { today })
      .andWhere('i.status NOT IN (:...statuses)', {
        statuses: ['done', 'cancelled'],
      })
      .getCount();
    const sums = await this.issueRepo
      .createQueryBuilder('i')
      .select(
        'COALESCE(SUM(i.original_est) / 3600.0, 0)',
        'est',
      )
      .addSelect('COALESCE(SUM(i.time_logged) / 3600.0, 0)', 'act')
      .where('i.assignee_id = :userId', { userId: payload.userId })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL');
    if (startDate && endDate) {
      sums
        .andWhere('i.created_at::date >= :start', { start: startDate })
        .andWhere('i.created_at::date <= :end', { end: endDate });
    }
    const row = await sums.getRawOne<{ est: string; act: string }>();
    const storyPointRow = await this.issueRepo
      .createQueryBuilder('i')
      .select(
        "COALESCE(SUM(CASE WHEN i.status = 'done' AND i.completed_at IS NOT NULL AND i.completed_at::date >= :start AND i.completed_at::date <= :end THEN COALESCE(i.story_points, 0) ELSE 0 END), 0)",
        'completed',
      )
      .addSelect(
        'COALESCE(SUM(CASE WHEN i.created_at::date >= :start AND i.created_at::date <= :end THEN COALESCE(i.story_points, 0) ELSE 0 END), 0)',
        'expected',
      )
      .where('i.assignee_id = :userId', { userId: payload.userId })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .setParameters({
        start: startDate ?? '0001-01-01',
        end: endDate ?? '9999-12-31',
      })
      .getRawOne<{ completed: string; expected: string }>();
    return {
      tasksStarted,
      tasksCompleted,
      tasksOverdue,
      estimatedHours: parseFloat(row?.est ?? '0') || 0,
      actualHours: parseFloat(row?.act ?? '0') || 0,
      completedStoryPoints: parseFloat(storyPointRow?.completed ?? '0') || 0,
      expectedStoryPoints: parseFloat(storyPointRow?.expected ?? '0') || 0,
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_RANGE_STATS)
  async getRangeStats(
    @Payload()
    payload: {
      userId: string; // caller
      orgId: string;
      authRole?: string;
      targetUserId?: string;
      scope?: 'assigned_to';
      startDate: string; // YYYY-MM-DD
      endDate: string; // YYYY-MM-DD
      timezone: string; // IANA
      compareToPrevious?: boolean;
    },
  ) {
    const scope = (payload.scope ?? 'assigned_to') as 'assigned_to';
    if (scope !== 'assigned_to') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Unsupported scope; only assigned_to is supported',
      });
    }
    const tz = payload.timezone?.trim() || 'UTC';
    const startDate = payload.startDate?.trim();
    const endDate = payload.endDate?.trim();
    if (
      !startDate ||
      !endDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endDate)
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'startDate and endDate are required (YYYY-MM-DD)',
      });
    }

    const elevated = ['manager', 'org_admin', 'super_admin'].includes(
      String(payload.authRole ?? '').toLowerCase(),
    );
    const requested =
      payload.targetUserId?.trim() && payload.targetUserId.trim() !== payload.userId
        ? payload.targetUserId.trim()
        : payload.userId;
    if (requested !== payload.userId && !elevated) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You can only view your own task stats',
      });
    }

    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: requested,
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
        startDate,
        endDate,
        timezone: tz,
        scope,
        userId: requested,
        tasksStarted: 0,
        tasksCompleted: 0,
        tasksOverdue: 0,
        estimatedHours: 0,
        actualHours: 0,
        efficiency: null as number | null,
        dataQuality: {
          pctMissingEstimates: null as number | null,
          pctMissingTimeLogs: null as number | null,
        },
        dataConfidence: 1,
        confidenceReasons: [] as string[],
      };
    }

    const { startUtc, endExclusiveUtc } = getIsoDateRangeUtcBounds(
      startDate,
      endDate,
      tz,
    );

    const worklogRows = await this.worklogRepo
      .createQueryBuilder('w')
      .select('w.issue_id', 'issueId')
      .addSelect('SUM(w.time_spent)', 'sumSpent')
      .where('w.user_id = :uid', { uid: requested })
      .andWhere('w.logged_date >= :startDate', { startDate })
      .andWhere('w.logged_date <= :endDate', { endDate })
      .groupBy('w.issue_id')
      .getRawMany<{ issueId: string; sumSpent: string }>();
    const worklogIssueIds = worklogRows.map((r) => r.issueId);
    const actualHours =
      (worklogRows.reduce(
        (sum, r) => sum + (parseInt(r.sumSpent ?? '0', 10) || 0),
        0,
      ) /
        3600) ||
      0;

    const completedQb = this.issueRepo
      .createQueryBuilder('i')
      .select('i.id', 'id')
      .where('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere("i.status = 'done'")
      .andWhere('i.completed_at IS NOT NULL')
      .andWhere('i.completed_at >= :startUtc', { startUtc })
      .andWhere('i.completed_at < :endUtc', { endUtc: endExclusiveUtc })
      .andWhere(
        worklogIssueIds.length > 0
          ? '(i.assignee_id = :uid OR i.id IN (:...wlIds))'
          : 'i.assignee_id = :uid',
        { uid: requested, wlIds: worklogIssueIds },
      );
    const completedIdsRaw = await completedQb.getRawMany<{ id: string }>();
    const completedIds = completedIdsRaw.map((r) => r.id);

    const startedQb = this.issueRepo
      .createQueryBuilder('i')
      .select('i.id', 'id')
      .where('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('i.created_at >= :startUtc', { startUtc })
      .andWhere('i.created_at < :endUtc', { endUtc: endExclusiveUtc })
      .andWhere(
        worklogIssueIds.length > 0
          ? '(i.assignee_id = :uid OR i.id IN (:...wlIds))'
          : 'i.assignee_id = :uid',
        { uid: requested, wlIds: worklogIssueIds },
      );
    const startedIdsRaw = await startedQb.getRawMany<{ id: string }>();
    const startedIds = startedIdsRaw.map((r) => r.id);

    const today = new Date().toISOString().slice(0, 10);
    const tasksOverdue = await this.issueRepo
      .createQueryBuilder('i')
      .where('i.assignee_id = :uid', { uid: requested })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('i.due_date IS NOT NULL')
      .andWhere('i.due_date < :today', { today })
      .andWhere('i.status NOT IN (:...statuses)', {
        statuses: ['done', 'cancelled'],
      })
      .getCount();

    const includedIssueIds = [
      ...new Set([...worklogIssueIds, ...completedIds, ...startedIds]),
    ];

    let estimatedHours = 0;
    let pctMissingEstimates: number | null = null;
    let pctMissingTimeLogs: number | null = null;
    if (includedIssueIds.length > 0) {
      const estRow = await this.issueRepo
        .createQueryBuilder('i')
        .select('COALESCE(SUM(i.original_est) / 3600.0, 0)', 'est')
        .addSelect(
          'COALESCE(SUM(CASE WHEN i.original_est IS NULL OR i.original_est <= 0 THEN 1 ELSE 0 END), 0)',
          'missingEst',
        )
        .where('i.id IN (:...ids)', { ids: includedIssueIds })
        .getRawOne<{ est: string; missingEst: string }>();
      estimatedHours = parseFloat(estRow?.est ?? '0') || 0;
      const missingEst = parseInt(estRow?.missingEst ?? '0', 10) || 0;
      pctMissingEstimates = (missingEst / includedIssueIds.length) * 100;

      if (completedIds.length > 0) {
        const wlSet = new Set(worklogIssueIds);
        const missingWl = completedIds.filter((id) => !wlSet.has(id)).length;
        pctMissingTimeLogs = (missingWl / completedIds.length) * 100;
      } else {
        pctMissingTimeLogs = null;
      }
    }

    const efficiency = actualHours > 0 ? estimatedHours / actualHours : null;

    const confidenceReasons: string[] = [];
    let dataConfidence = 1;
    if (pctMissingEstimates != null && pctMissingEstimates >= 50) {
      confidenceReasons.push('missing_estimates');
      dataConfidence -= 0.2;
    }
    if (pctMissingTimeLogs != null && pctMissingTimeLogs >= 50) {
      confidenceReasons.push('missing_time_logs');
      dataConfidence -= 0.2;
    }
    dataConfidence = Math.max(0, Math.min(1, dataConfidence));

    const base = {
      startDate,
      endDate,
      timezone: tz,
      scope,
      userId: requested,
      tasksStarted: startedIds.length,
      tasksCompleted: completedIds.length,
      tasksOverdue,
      estimatedHours,
      actualHours,
      efficiency,
      dataQuality: {
        pctMissingEstimates,
        pctMissingTimeLogs,
      },
      dataConfidence,
      confidenceReasons,
    };

    if (!payload.compareToPrevious) return base;

    const start = DateTime.fromISO(startDate, { zone: tz }).startOf('day');
    const end = DateTime.fromISO(endDate, { zone: tz }).startOf('day');
    const days = Math.floor(end.diff(start, 'days').days) + 1;
    const prevEnd = start.minus({ days: 1 });
    const prevStart = prevEnd.minus({ days: days - 1 });
    const prevStartDate = prevStart.toISODate()!;
    const prevEndDate = prevEnd.toISODate()!;

    const prev = (await this.getRangeStats({
      ...payload,
      targetUserId: requested,
      startDate: prevStartDate,
      endDate: prevEndDate,
      compareToPrevious: false,
    })) as typeof base;

    const deltaPct = (cur: number, prevVal: number): number | null => {
      if (prevVal <= 0) return null;
      return Math.round(((cur - prevVal) / prevVal) * 10000) / 100;
    };

    return {
      ...base,
      compareToPrevious: {
        previousStartDate: prevStartDate,
        previousEndDate: prevEndDate,
        tasksCompletedDeltaPct: deltaPct(base.tasksCompleted, prev.tasksCompleted),
        actualHoursDeltaPct: deltaPct(base.actualHours, prev.actualHours),
      },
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
    const issues = await this.issueRepo
      .createQueryBuilder('i')
      .where('i.assignee_id = :userId', { userId: payload.userId })
      .andWhere('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere(
        '(i.completed_at IS NOT NULL AND i.completed_at::date BETWEEN :rstart AND :rend) OR (i.updated_at::date BETWEEN :rstart AND :rend) OR (i.created_at::date BETWEEN :rstart AND :rend)',
        {
          rstart: payload.startDate,
          rend: payload.endDate,
        },
      )
      .orderBy('i.updated_at', 'DESC')
      .getMany();

    return issues.map((issue) => {
      const est = (issue.originalEst ?? 0) / 3600;
      const act = (issue.timeLogged ?? 0) / 3600;
      let efficiencyPct: number | null = null;
      if (est > 0) {
        efficiencyPct = Math.min(100, Math.round((act / est) * 100));
      } else if (act > 0) {
        efficiencyPct = 100;
      }
      return {
        task: {
          id: issue.id,
          title: issue.title,
          status: issue.status,
          projectId: issue.projectId,
          columnId: null,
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
    const rows = await this.issueRepo
      .createQueryBuilder('i')
      .select('i.id', 'taskId')
      .addSelect('i.assignee_id', 'userId')
      .addSelect('i.project_id', 'projectId')
      .where('i.project_id IN (:...ids)', { ids: projectIds })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('i.due_date < :today', { today })
      .andWhere('i.status NOT IN (:...statuses)', {
        statuses: ['done', 'cancelled'],
      })
      .getRawMany<{
        taskId: string;
        userId: string | null;
        projectId: string;
      }>();
    return rows.map((t) => ({
      taskId: t.taskId,
      userId: t.userId,
      projectId: t.projectId,
    }));
  }

  /** §16.2 — soft delete (alias of archive semantics). */
  @MessagePattern(NATS_PATTERNS.TASK.DELETE_ISSUE)
  async deleteIssue(@Payload() payload: IdPayload) {
    return this.archive(payload);
  }

  @MessagePattern(NATS_PATTERNS.TASK.TRANSITION_ISSUE)
  async transitionIssue(@Payload() payload: ChangeStatusPayload) {
    return this.changeStatus(payload);
  }

  @MessagePattern(NATS_PATTERNS.TASK.ASSIGN_ISSUE)
  async assignIssue(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      assigneeId: string | null;
      authRole?: string;
    },
  ) {
    const issue = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.issueService.assertIssueEditCap(
      issue,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    const fromAssigneeId = issue.assigneeId;
    await this.issueRepo.update(payload.id, {
      assigneeId: payload.assigneeId,
    });
    this.emit('issue.assignee_changed', {
      issueId: issue.id,
      projectId: issue.projectId,
      orgId: payload.orgId,
      userId: payload.userId,
      fromAssigneeId,
      toAssigneeId: payload.assigneeId,
    });
    void this.issueActivityService.record(issue.id, payload.userId, 'assigned', {
      fromAssigneeId,
      toAssigneeId: payload.assigneeId,
    });
    this.emit('task.assigned', {
      taskId: issue.id,
      assigneeId: payload.assigneeId,
      orgId: payload.orgId,
      projectId: issue.projectId,
      assignedBy: payload.userId,
    });
    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(
      await this.taskService.findOneOrThrow(payload.id, payload.orgId),
      columns,
    );
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_WORKLOG)
  async addWorklog(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      issueId?: string;
      taskId?: string;
      timeSpent: number;
      comment?: string;
      loggedDate?: string;
      source?: string;
      authRole?: string;
    },
  ) {
    const id = payload.issueId ?? payload.taskId;
    if (!id || payload.timeSpent == null)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issueId and timeSpent required',
      });
    return this.issueService.logWork({
      issueId: id,
      userId: payload.userId,
      orgId: payload.orgId,
      timeSpent: payload.timeSpent,
      comment: payload.comment,
      loggedDate: payload.loggedDate,
      source: payload.source,
      authRole: payload.authRole,
    });
  }

  @MessagePattern(NATS_PATTERNS.TASK.LIST_WORKLOGS)
  async listWorklogs(
    @Payload()
    payload: IdPayload & { issueId?: string; authRole?: string },
  ) {
    const id = payload.issueId ?? payload.taskId ?? payload.id;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issue id required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    return this.worklogRepo.find({
      where: { issueId: id },
      order: { createdAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_WATCHER)
  async addWatcher(@Payload() payload: IdPayload & { watchUserId?: string }) {
    const id = payload.taskId ?? payload.id;
    const watchUserId = payload.watchUserId ?? payload.userId;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issue id required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.watcherRepo.save(
      this.watcherRepo.create({ issueId: id, userId: watchUserId }),
    );
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.REMOVE_WATCHER)
  async removeWatcher(@Payload() payload: IdPayload & { watchUserId?: string }) {
    const id = payload.taskId ?? payload.id;
    const watchUserId = payload.watchUserId ?? payload.userId;
    if (!id)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issue id required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    await this.watcherRepo.delete({ issueId: id, userId: watchUserId });
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.ADD_ISSUE_LINK)
  async addIssueLink(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      issueId?: string;
      taskId?: string;
      targetIssueId: string;
      linkType: IssueLinkType | string;
      authRole?: string;
    },
  ) {
    const id = payload.issueId ?? payload.taskId;
    if (!id || !payload.targetIssueId || !payload.linkType)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issueId, targetIssueId, linkType required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    const norm = normalizeIssueLink(id, payload.targetIssueId, payload.linkType);
    const srcIssue = await this.taskService.findOneOrThrow(norm.sourceId, payload.orgId);
    const tgtIssue = await this.taskService.findOneOrThrow(norm.targetId, payload.orgId);
    if (
      srcIssue.projectId !== issue.projectId ||
      tgtIssue.projectId !== issue.projectId
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid target issue',
      });
    }
    await assertLinkBusinessRules(
      this.linkRepo,
      norm.sourceId,
      norm.targetId,
      String(norm.linkType),
    );
    const link = await this.linkRepo.save(
      this.linkRepo.create({
        sourceId: norm.sourceId,
        targetId: norm.targetId,
        linkType: norm.linkType,
        createdBy: payload.userId,
      }),
    );
    void this.issueActivityService.record(id, payload.userId, 'link_added', {
      targetIssueId: norm.targetId,
      linkType: norm.linkType,
    });
    return link;
  }

  @MessagePattern(NATS_PATTERNS.TASK.REMOVE_ISSUE_LINK)
  async removeIssueLink(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      issueId?: string;
      taskId?: string;
      linkId: string;
      authRole?: string;
    },
  ) {
    const id = payload.issueId ?? payload.taskId;
    if (!id || !payload.linkId)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'issueId and linkId required',
      });
    const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    const link = await this.linkRepo.findOne({
      where: { id: payload.linkId },
    });
    if (
      link &&
      link.sourceId !== id &&
      link.targetId !== id
    ) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Link not found',
      });
    }
    if (!link)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Link not found',
      });
    await this.linkRepo.remove(link);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TASK.BULK_UPDATE_ISSUES)
  async bulkUpdateIssues(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      issueIds: string[];
      updates: Partial<{
        status: string;
        assigneeId: string | null;
        sprintId: string | null;
      }>;
      authRole?: string;
    },
  ) {
    if (!payload.issueIds?.length)
      return { updated: 0 };
    let n = 0;
    for (const id of payload.issueIds) {
      const issue = await this.taskService.findOneOrThrow(id, payload.orgId);
      await this.taskService.assertProjectMembership(
        payload.userId,
        payload.orgId,
        issue.projectId,
        payload.authRole,
      );
      await this.issueService.assertIssueNotInCompletedSprint(
        issue,
        payload.userId,
        payload.orgId,
        payload.authRole,
      );
      const u: Partial<Issue> = {};
      if (payload.updates.status !== undefined)
        u.status = payload.updates.status;
      if (payload.updates.assigneeId !== undefined)
        u.assigneeId = payload.updates.assigneeId;
      if (payload.updates.sprintId !== undefined) {
        const sid = payload.updates.sprintId;
        if (sid === null || sid === '') {
          u.sprintId = null;
        } else {
          await this.issueService.assertSprintInProject(
            sid,
            issue.projectId,
            payload.userId,
            payload.orgId,
            payload.authRole,
          );
          u.sprintId = sid;
        }
      }
      if (Object.keys(u).length) {
        await this.issueRepo.update(id, u as QueryDeepPartialEntity<Issue>);
        n++;
      }
    }
    return { updated: n };
  }

  @MessagePattern(NATS_PATTERNS.TASK.RANK_ISSUE)
  async rankIssue(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      rank: number;
      sprintId?: string | null;
      expectedUpdatedAt?: string;
      authRole?: string;
    },
  ) {
    await this.issueService.rankIssue(
      payload.id,
      payload.rank,
      payload.sprintId,
      payload.userId,
      payload.orgId,
      payload.expectedUpdatedAt,
      payload.authRole,
    );
    const issue = await this.taskService.findOneOrThrow(payload.id, payload.orgId);
    this.emit('issue.ranked', {
      issueId: issue.id,
      projectId: issue.projectId,
      orgId: payload.orgId,
      newRank: issue.rank,
      sprintId: issue.sprintId,
    });
    const columns = await this.taskService.getColumnsForProject(
      issue.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
    return this.issueService.toTaskLike(issue, columns);
  }

  // Subject literal matches NATS_PATTERNS.TASK.SPRINT_STATS (avoids BAD_SUBJECT if dist/libs/shared is stale).
  @MessagePattern('task.sprint_stats')
  async sprintStats(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      sprintId: string;
      authRole?: string;
    },
  ) {
    return this.issueService.getSprintStats(
      payload.projectId,
      payload.sprintId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );
  }

  @MessagePattern(NATS_PATTERNS.TASK.SPRINT_SNAPSHOT)
  async sprintSnapshot(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      sprintId: string;
      authRole?: string;
    },
  ) {
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      payload.projectId,
      payload.authRole,
    );
    const issues = await this.issueRepo.find({
      where: {
        projectId: payload.projectId,
        sprintId: payload.sprintId,
        deletedAt: IsNull(),
      },
      order: { rank: 'ASC' },
    });
    return {
      issueCount: issues.length,
      createdAt: new Date().toISOString(),
      issues: issues.map((i) => ({
        id: i.id,
        key: i.key,
        status: i.status,
        issueType: i.issueType,
        assigneeId: i.assigneeId,
        storyPoints: i.storyPoints,
        rank: i.rank,
        resolution: i.resolution,
        completedAt: i.completedAt,
      })),
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.SEARCH_ISSUES)
  async searchIssues(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      /** RWQL string (§03); optional ORDER BY … at end */
      rwql?: string;
      q?: string;
      status?: string;
      assigneeId?: string;
      versionId?: string;
      page?: number;
      limit?: number;
      orderBy?: string;
      authRole?: string;
    },
  ) {
    const { issues, total, page, limit } =
      await this.issueService.searchIssues({
        rwql: payload.rwql,
        q: payload.q,
        status: payload.status,
        assigneeId: payload.assigneeId,
        versionId: payload.versionId,
        projectId: payload.projectId,
        orgId: payload.orgId,
        userId: payload.userId,
        authRole: payload.authRole,
        page: payload.page,
        limit: payload.limit,
        orderBy: payload.orderBy,
      });

    const columns = await this.taskService.getColumnsForProject(
      payload.projectId,
      payload.userId,
      payload.orgId,
      payload.authRole,
    );

    return {
      data: issues.map((i) => this.issueService.toTaskLike(i, columns)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const issues = await this.issueRepo.find({ where: { organizationId: orgId } });
    const issueIds = issues.map((i) => i.id);
    const [comments, worklogs] = await Promise.all([
      issueIds.length
        ? this.commentRepo.find({ where: { issueId: In(issueIds) } })
        : [],
      issueIds.length
        ? this.worklogRepo.find({ where: { issueId: In(issueIds) } })
        : [],
    ]);
    return { issues, comments, worklogs, exportedAt: new Date().toISOString() };
  }

  @MessagePattern(NATS_PATTERNS.TASK.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const issueIds = (
      await this.issueRepo.find({ where: { organizationId: orgId }, select: ['id'] })
    ).map((i) => i.id);
    if (issueIds.length > 0) {
      await this.watcherRepo.delete({ issueId: In(issueIds) });
      await this.attachmentRepo.delete({ issueId: In(issueIds) });
      await this.linkRepo
        .createQueryBuilder()
        .delete()
        .where('source_id IN (:...issueIds) OR target_id IN (:...issueIds)', {
          issueIds,
        })
        .execute();
      await this.statusHistoryRepo.delete({ issueId: In(issueIds) });
      await this.commentRepo.delete({ issueId: In(issueIds) });
      await this.worklogRepo.delete({ issueId: In(issueIds) });
    }
    const result = await this.issueRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      issuesRemoved: result.affected ?? 0,
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.GET_SCHEDULE)
  async getSchedule(
    @Payload()
    payload: {
      orgId: string;
      userId: string;
      projectId?: string;
      from?: string;
      to?: string;
      authRole?: string;
    },
  ) {
    const qb = this.issueRepo
      .createQueryBuilder('i')
      .where('i.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('i.deleted_at IS NULL')
      .andWhere('(i.start_date IS NOT NULL OR i.due_date IS NOT NULL)');
    if (payload.projectId) {
      qb.andWhere('i.project_id = :projectId', { projectId: payload.projectId });
    }
    if (payload.from) {
      qb.andWhere('COALESCE(i.due_date, i.start_date) >= :from', { from: payload.from });
    }
    if (payload.to) {
      qb.andWhere('COALESCE(i.start_date, i.due_date) <= :to', { to: payload.to });
    }
    const issues = await qb.orderBy('i.start_date', 'ASC', 'NULLS LAST').getMany();
    return {
      data: issues.map((i) => ({
        id: i.id,
        key: i.key,
        title: i.title,
        projectId: i.projectId,
        startDate: i.startDate,
        dueDate: i.dueDate,
        status: i.status,
        assigneeId: i.assigneeId,
        priority: i.priority,
      })),
    };
  }

  @MessagePattern(NATS_PATTERNS.TASK.SET_RECURRENCE)
  async setRecurrence(
    @Payload()
    payload: {
      orgId: string;
      userId: string;
      issueId: string;
      rule: Record<string, unknown> | null;
      authRole?: string;
    },
  ) {
    const issue = await this.taskService.findOneOrThrow(payload.issueId, payload.orgId);
    await this.taskService.assertProjectMembership(
      payload.userId,
      payload.orgId,
      issue.projectId,
      payload.authRole,
    );
    issue.recurrenceRule = payload.rule;
    await this.issueRepo.save(issue);
    return { id: issue.id, recurrenceRule: issue.recurrenceRule };
  }

  @MessagePattern(NATS_PATTERNS.TASK.SPAWN_RECURRING_ISSUES)
  async spawnRecurringIssuesManual(): Promise<{ spawned: boolean }> {
    await this.recurrenceCron.spawnRecurringIssues();
    return { spawned: true };
  }
}

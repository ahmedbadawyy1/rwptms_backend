import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  IsNull,
  QueryDeepPartialEntity,
  Repository,
} from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import type { ProjectCapabilityResource } from '@rwptms/shared';
import { NATS_PATTERNS, roundHours } from '@rwptms/shared';
import { Issue, Worklog, WorklogPeriodLock } from '../entities';
import type { IssueWorkflowStatus } from '../constants/issue.enums';
import { WORKLOG_SOURCES } from '../constants/issue.enums';
import { TaskService } from './task.service';
import { TaskStateMachineService } from './task-state-machine.service';
import { IssueSequenceService } from './issue-sequence.service';
import { IssueActivityService } from './issue-activity.service';
import { hoursToSeconds, toIssuePriority } from './issue.utils';
import {
  applyRwqlOrder,
  applyRwqlWhere,
  splitRwqlWhereAndOrder,
  type RwqlContext,
} from './rwql-parser';
import { rankAfter, rankBetween } from './rank.utils';
import { validateCustomFields } from '../utils/validate-custom-fields';

export type CreateIssueDto = {
  userId: string;
  orgId: string;
  projectId: string;
  /** When omitted, first non-done column by position (typical “To Do” / backlog column). */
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
  /** Parent epic in the same project (issueType=epic). */
  epicId?: string | null;
  /** JP-074 */
  versionId?: string | null;
  /** Optional sprint assignment; validated against project sprints */
  sprintId?: string | null;
  storyPoints?: number | null;
  authRole?: string;
  customFields?: Record<string, unknown>;
  startDate?: string;
};

/** Partial update — all fields except id/userId/orgId optional */
export type UpdateIssueDto = {
  id: string;
  userId: string;
  orgId: string;
  projectId: string;
  columnId?: string;
  title?: string;
  description?: string;
  assigneeId?: string | null;
  priority?: string;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string | null;
  issueType?: string;
  /** Set null to clear epic link */
  epicId?: string | null;
  /** JP-074 — set null to clear */
  versionId?: string | null;
  /** Set null to return issue to product backlog */
  sprintId?: string | null;
  storyPoints?: number | null;
  authRole?: string;
  /** When set, runs transition + history + merged fields */
  status?: IssueWorkflowStatus;
  resolution?: string | null;
  role?: string;
  customFields?: Record<string, unknown>;
  startDate?: string;
  /** Snapshot plan dates for Gantt planned-vs-actual */
  baselineStartDate?: string | null;
  baselineDueDate?: string | null;
};

@Injectable()
export class IssueService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Issue) private readonly issueRepo: Repository<Issue>,
    @InjectRepository(Worklog) private readonly worklogRepo: Repository<Worklog>,
    @InjectRepository(WorklogPeriodLock)
    private readonly worklogLockRepo: Repository<WorklogPeriodLock>,
    private readonly taskService: TaskService,
    private readonly stateMachine: TaskStateMachineService,
    private readonly issueSequenceService: IssueSequenceService,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    private readonly activity: IssueActivityService,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private async loadFieldDefinitions(
    projectId: string,
    orgId: string,
    userId: string,
    authRole?: string,
  ): Promise<
    Array<{
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
    }>
  > {
    const rows = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_FIELD_DEFINITIONS, {
        orgId,
        projectId,
        userId,
        authRole,
      }),
    ).catch(() => [])) as Array<{
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
    }>;
    return rows ?? [];
  }

  /** JP-080 — automation + realtime */
  private async assertVersionInProject(
    versionId: string,
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<void> {
    const rows = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_VERSIONS, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null)) as Array<{ id: string }> | null;
    if (!rows?.some((v) => v.id === versionId)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid fix version for this project',
      });
    }
  }

  private emitAssigneeChanged(
    issue: Issue,
    orgId: string,
    userId: string,
    fromAssigneeId: string | null,
    toAssigneeId: string | null,
  ): void {
    if (String(fromAssigneeId ?? '') === String(toAssigneeId ?? '')) return;
    this.emit('issue.assignee_changed', {
      issueId: issue.id,
      projectId: issue.projectId,
      orgId,
      userId,
      fromAssigneeId: fromAssigneeId ?? null,
      toAssigneeId: toAssigneeId ?? null,
    });
  }

  private issueResource(issue: Issue): ProjectCapabilityResource {
    return {
      issueAssigneeId: issue.assigneeId,
      issueReporterId: issue.reporterId,
      issueCreatedBy: issue.createdBy,
    };
  }

  /** Ensures sprint id belongs to the given project (via project-svc). */
  async assertSprintInProject(
    sprintId: string,
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<void> {
    const rows = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_SPRINTS, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null)) as Array<{ id: string }> | null;
    if (!rows?.some((s) => s.id === sprintId)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Sprint not found for this project',
      });
    }
  }

  /** Ensures epicId references an epic issue in the same project/org. */
  async assertEpicInProject(
    epicId: string,
    projectId: string,
    orgId: string,
  ): Promise<Issue> {
    const epic = await this.taskService.findOneOrThrow(epicId, orgId, projectId);
    if (String(epic.issueType) !== 'epic') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'epicId must reference an issue of type epic',
      });
    }
    if (epic.projectId !== projectId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Epic must belong to the same project',
      });
    }
    return epic;
  }

  /**
   * Professional / Jira-like: one level of subtasks only.
   * Parent must be story | task | bug (not epic, not another subtask).
   */
  assertValidSubtaskParent(parent: Issue): void {
    const t = String(parent.issueType).toLowerCase();
    if (t === 'epic') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Epic cannot be assigned as subtask parent',
      });
    }
    if (t === 'subtask') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message:
          'Subtask cannot be nested under another subtask; parent must be a story, task, or bug',
      });
    }
    if (!['story', 'task', 'bug'].includes(t)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Subtask parent must be a story, task, or bug',
      });
    }
  }

  /** Blocks mutations when the issue is in a completed sprint (read-only). */
  async assertIssueNotInCompletedSprint(
    issue: Issue,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<void> {
    if (!issue.sprintId) return;
    const rows = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_SPRINTS, {
        userId,
        orgId,
        projectId: issue.projectId,
        authRole,
      }),
    ).catch(() => null)) as Array<{ id: string; status: string }> | null;
    const sp = rows?.find((s) => s.id === issue.sprintId);
    if (sp?.status === 'completed') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message:
          'Issue belongs to a completed sprint and cannot be modified.',
      });
    }
  }

  async isSprintActive(
    sprintId: string,
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<boolean> {
    const rows = (await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_SPRINTS, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null)) as Array<{ id: string; status: string }> | null;
    return rows?.some((s) => s.id === sprintId && s.status === 'active') ?? false;
  }

  async recordSprintScopeChangeIfActive(params: {
    issue: Issue;
    oldSprintId: string | null;
    newSprintId: string | null;
    userId: string;
    orgId: string;
    authRole?: string;
  }): Promise<void> {
    if (params.oldSprintId === params.newSprintId) return;
    const activeOld = params.oldSprintId
      ? await this.isSprintActive(
          params.oldSprintId,
          params.issue.projectId,
          params.userId,
          params.orgId,
          params.authRole,
        )
      : false;
    const activeNew = params.newSprintId
      ? await this.isSprintActive(
          params.newSprintId,
          params.issue.projectId,
          params.userId,
          params.orgId,
          params.authRole,
        )
      : false;
    if (!activeOld && !activeNew) return;
    await this.activity.record(params.issue.id, params.userId, 'scope_changed', {
      scope_change: true,
      fromSprintId: params.oldSprintId,
      toSprintId: params.newSprintId,
      activeSprintChange: true,
    });
  }

  /** JP-002 — §11 edit any vs own issue */
  async assertIssueEditCap(
    issue: Issue,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<void> {
    const res = this.issueResource(issue);
    try {
      await this.taskService.assertProjectCapability(
        userId,
        orgId,
        issue.projectId,
        authRole,
        'issue:edit_any',
        res,
      );
    } catch {
      await this.taskService.assertProjectCapability(
        userId,
        orgId,
        issue.projectId,
        authRole,
        'issue:edit_own',
        res,
      );
    }
  }

  /** Reorder / drag across columns — same rules as transition_issue (JP-021). */
  async assertTransitionAllowed(
    issue: Issue,
    to: IssueWorkflowStatus,
    userId: string,
    orgId: string,
    role: string | undefined,
    authRole?: string,
  ): Promise<void> {
    await this.taskService.assertProjectCapability(
      userId,
      orgId,
      issue.projectId,
      authRole,
      'issue:transition',
    );
    const wf = await this.taskService.getWorkflowForProject(
      userId,
      orgId,
      issue.projectId,
      authRole,
    );
    const from = issue.status as IssueWorkflowStatus;
    this.stateMachine.validateTransition(from, to, role, userId, issue, wf);
  }

  async assertIssueDeleteCap(
    issue: Issue,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<void> {
    const res = this.issueResource(issue);
    try {
      await this.taskService.assertProjectCapability(
        userId,
        orgId,
        issue.projectId,
        authRole,
        'issue:delete_any',
        res,
      );
    } catch {
      await this.taskService.assertProjectCapability(
        userId,
        orgId,
        issue.projectId,
        authRole,
        'issue:delete_own',
        res,
      );
    }
  }

  toTaskLike(
    i: Issue,
    columns?: Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
    }>,
  ): Record<string, unknown> {
    // Omit relations — spreading the entity can pull loaded relations and break JSON (circular refs).
    const {
      comments: _comments,
      attachments: _attachments,
      ...issue
    } = i as Issue & {
      comments?: unknown;
      attachments?: unknown;
    };
    const columnId = columns
      ? this.taskService.columnIdForIssueStatusString(issue.status, columns)
      : null;
    return {
      ...issue,
      tags: issue.labels,
      estimatedHours:
        issue.originalEst != null
          ? String(roundHours(issue.originalEst / 3600))
          : null,
      actualHours: String(roundHours((issue.timeLogged ?? 0) / 3600)),
      parentTaskId: issue.parentId,
      versionId: issue.versionId ?? null,
      columnId,
      isArchived: issue.deletedAt != null,
      position: issue.rank,
      resolution: issue.resolution ?? null,
      /** Product backlog: no sprint assigned (Jira-style). */
      inBacklog: issue.sprintId == null,
    };
  }

  async createIssue(dto: CreateIssueDto): Promise<Issue> {
    await this.taskService.assertProjectMembership(
      dto.userId,
      dto.orgId,
      dto.projectId,
      dto.authRole,
    );
    await this.taskService.assertProjectCapability(
      dto.userId,
      dto.orgId,
      dto.projectId,
      dto.authRole,
      'issue:create',
    );

    const { organizationId, key: projectKey } =
      await this.taskService.getProjectMeta(
        dto.projectId,
        dto.userId,
        dto.orgId,
        dto.authRole,
      );

    const n = await this.issueSequenceService.allocateNextNumber(dto.projectId);
    const issueKey = `${projectKey}-${n}`;

    let columnId = dto.columnId;
    if (!columnId) {
      const cols = await this.taskService.getColumnsForProject(
        dto.projectId,
        dto.userId,
        dto.orgId,
        dto.authRole,
      );
      const sorted = [...cols]
        .filter((c) => !c.isDoneCol)
        .sort((a, b) => a.position - b.position);
      if (!sorted.length) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Project has no suitable column for new issues',
        });
      }
      columnId = sorted[0].id;
    }

    const status = await this.taskService.resolveStatusFromColumnId(
      dto.projectId,
      columnId,
      dto.userId,
      dto.orgId,
      dto.authRole,
    );

    let parentIssue: Issue | null = null;
    if (dto.parentTaskId) {
      parentIssue = await this.taskService.findOneOrThrow(dto.parentTaskId, dto.orgId);
      if (parentIssue.projectId !== dto.projectId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Subtask parent must belong to same project',
        });
      }
      this.assertValidSubtaskParent(parentIssue);
    }
    if ((dto.issueType ?? 'task') === 'subtask' && !dto.parentTaskId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Subtask requires parentTaskId',
      });
    }
    if ((dto.issueType ?? 'task') === 'epic' && dto.parentTaskId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Epic cannot be created as subtask',
      });
    }
    if ((dto.issueType ?? 'task') === 'epic' && dto.epicId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Epic cannot be linked under another epic',
      });
    }

    let epicId: string | null = null;
    if (dto.epicId) {
      await this.assertEpicInProject(dto.epicId, dto.projectId, dto.orgId);
      epicId = dto.epicId;
    } else if ((dto.issueType ?? 'task') === 'subtask' && parentIssue?.epicId) {
      // Inherit initiative from parent work item (Jira-like).
      epicId = parentIssue.epicId;
    }

    let sprintId: string | null = null;
    if (dto.sprintId) {
      await this.assertSprintInProject(
        dto.sprintId,
        dto.projectId,
        dto.userId,
        dto.orgId,
        dto.authRole,
      );
      sprintId = dto.sprintId;
    }
    if ((dto.issueType ?? 'task') === 'subtask' && parentIssue) {
      sprintId = parentIssue.sprintId;
    }

    let storyPointsVal: number | null = null;
    if (dto.storyPoints != null && dto.storyPoints !== undefined) {
      storyPointsVal = Math.max(
        0,
        Math.min(32767, Math.round(Number(dto.storyPoints))),
      );
    }

    const maxRank = await this.issueRepo
      .createQueryBuilder('i')
      .select('MAX(i.rank)', 'max')
      .where('i.project_id = :projectId', { projectId: dto.projectId })
      .andWhere('i.deleted_at IS NULL')
      .getRawOne<{ max: string | null }>();
    const rank = rankAfter(maxRank?.max ?? null);

    let versionId: string | null = null;
    if (dto.versionId) {
      await this.assertVersionInProject(
        dto.versionId,
        dto.projectId,
        dto.userId,
        dto.orgId,
        dto.authRole,
      );
      versionId = dto.versionId;
    }

    const estSec = hoursToSeconds(dto.estimatedHours);
    const fieldDefs = await this.loadFieldDefinitions(
      dto.projectId,
      dto.orgId,
      dto.userId,
      dto.authRole,
    );
    const customFields = validateCustomFields(fieldDefs, dto.customFields);
    const issue = await this.issueRepo.save(
      this.issueRepo.create({
        projectId: dto.projectId,
        organizationId,
        key: issueKey,
        title: dto.title.trim(),
        description: dto.description ?? null,
        issueType: dto.issueType ?? 'task',
        status,
        priority: toIssuePriority(dto.priority),
        assigneeId: dto.assigneeId ?? null,
        reporterId: dto.userId,
        epicId,
        versionId,
        parentId: parentIssue?.id ?? dto.parentTaskId ?? null,
        sprintId,
        storyPoints: storyPointsVal,
        originalEst: estSec,
        remainingEst: estSec,
        timeLogged: 0,
        rank,
        dueDate: dto.dueDate ?? null,
        startDate: dto.startDate ?? null,
        labels: dto.tags ?? [],
        customFields,
        startedAt: null,
        completedAt: status === 'done' ? new Date() : null,
        resolution: status === 'done' ? 'Done' : null,
        createdBy: dto.userId,
        deletedAt: null,
      }),
    );

    await this.taskService.recordStatusChange(
      issue.id,
      dto.userId,
      null,
      String(status),
    );

    this.emit('task.created', {
      taskId: issue.id,
      projectId: issue.projectId,
      assigneeId: issue.assigneeId,
      createdBy: dto.userId,
      orgId: dto.orgId,
      title: issue.title,
      key: issue.key,
    });
    this.emit('issue.created', {
      issueId: issue.id,
      key: issue.key,
      projectId: issue.projectId,
      orgId: dto.orgId,
      createdBy: dto.userId,
    });

    await this.activity.record(issue.id, dto.userId, 'created', {
      key: issue.key,
      issueType: issue.issueType,
    });

    return issue;
  }

  /**
   * Full update: permissions, optional status transition + history, assignee notification.
   */
  async updateIssue(dto: UpdateIssueDto): Promise<Issue> {
    const issue = await this.taskService.findOneOrThrow(dto.id, dto.orgId);
    await this.taskService.assertProjectMembership(
      dto.userId,
      dto.orgId,
      issue.projectId,
      dto.authRole,
    );
    const jwtRole = dto.authRole ?? dto.role;
    const targetStatus = dto.status;
    if (targetStatus !== undefined && String(targetStatus) !== String(issue.status)) {
      return this.applyStatusAndFieldsUpdate(dto, issue, jwtRole);
    }
    if (dto.resolution !== undefined) {
      const doneStatuses = await this.taskService.getDoneStatusesForProject(
        dto.userId,
        dto.orgId,
        issue.projectId,
        dto.authRole,
      );
      const currentDone = doneStatuses.has(String(issue.status).toLowerCase());
      if (!currentDone && dto.resolution) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Resolution can only be set when issue is in DONE category',
        });
      }
    }

    await this.assertIssueEditCap(issue, dto.userId, dto.orgId, dto.authRole);

    const updates: Partial<Issue> = {};
    let parentIssue: Issue | null = null;

    if (dto.versionId !== undefined) {
      if (dto.versionId === null || dto.versionId === '') {
        updates.versionId = null;
      } else {
        await this.assertVersionInProject(
          dto.versionId,
          issue.projectId,
          dto.userId,
          dto.orgId,
          dto.authRole,
        );
        updates.versionId = dto.versionId;
      }
    }

    const fields: Array<[keyof Issue, keyof UpdateIssueDto]> = [
      ['title', 'title'],
      ['description', 'description'],
      ['assigneeId', 'assigneeId'],
      ['priority', 'priority'],
      ['dueDate', 'dueDate'],
      ['startDate', 'startDate'],
      ['baselineStartDate', 'baselineStartDate'],
      ['baselineDueDate', 'baselineDueDate'],
      ['parentId', 'parentTaskId'],
      ['issueType', 'issueType'],
    ];

    for (const [entityKey, payloadKey] of fields) {
      const val = dto[payloadKey];
      if (val === undefined) continue;
      let newVal: unknown = val;
      if (entityKey === 'priority') newVal = toIssuePriority(String(val));
      const oldVal = issue[entityKey];
      if (oldVal === newVal) continue;
      (updates as Record<string, unknown>)[entityKey] = newVal;
    }

    if (dto.parentTaskId !== undefined) {
      if (dto.parentTaskId === null || dto.parentTaskId === '') {
        updates.parentId = null;
      } else {
        parentIssue = await this.taskService.findOneOrThrow(dto.parentTaskId, dto.orgId);
        if (parentIssue.projectId !== issue.projectId) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Subtask parent must belong to same project',
          });
        }
        this.assertValidSubtaskParent(parentIssue);
        updates.parentId = parentIssue.id;
      }
    }
    const nextIssueType = String(updates.issueType ?? issue.issueType);
    const nextParentId = (updates.parentId ?? issue.parentId) as string | null;
    if (nextIssueType === 'subtask' && !nextParentId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Subtask requires parentTaskId',
      });
    }
    if (nextIssueType === 'epic' && nextParentId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Epic cannot be assigned as subtask',
      });
    }
    // Re-validate parent when converting to / staying as subtask
    if (nextIssueType === 'subtask' && nextParentId) {
      const parent =
        parentIssue ??
        (await this.taskService.findOneOrThrow(nextParentId, dto.orgId));
      this.assertValidSubtaskParent(parent);
      if (
        dto.epicId === undefined &&
        parent.epicId &&
        !(updates.epicId !== undefined)
      ) {
        // Keep initiative aligned when attaching under a parent with an epic
        if (!issue.epicId) updates.epicId = parent.epicId;
      }
    }

    if (dto.epicId !== undefined) {
      if (dto.epicId === null || dto.epicId === '') {
        updates.epicId = null;
      } else {
        if (nextIssueType === 'epic') {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Epic cannot be linked under another epic',
          });
        }
        if (dto.epicId === issue.id) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Issue cannot be its own epic',
          });
        }
        await this.assertEpicInProject(dto.epicId, issue.projectId, dto.orgId);
        updates.epicId = dto.epicId;
      }
    }

    if (dto.estimatedHours !== undefined) {
      const sec = hoursToSeconds(dto.estimatedHours);
      updates.originalEst = sec;
      updates.remainingEst = Math.max(0, sec - (issue.timeLogged ?? 0));
    }

    if (dto.tags !== undefined) {
      updates.labels = Array.isArray(dto.tags) ? dto.tags : issue.labels;
    }

    if (dto.customFields !== undefined) {
      const fieldDefs = await this.loadFieldDefinitions(
        issue.projectId,
        dto.orgId,
        dto.userId,
        dto.authRole,
      );
      updates.customFields = validateCustomFields(fieldDefs, dto.customFields);
    }

    if (dto.sprintId !== undefined) {
      if (dto.sprintId === null || dto.sprintId === '') {
        updates.sprintId = null;
      } else {
        await this.assertSprintInProject(
          dto.sprintId,
          issue.projectId,
          dto.userId,
          dto.orgId,
          dto.authRole,
        );
        updates.sprintId = dto.sprintId;
      }
    }
    if (nextIssueType === 'subtask') {
      const parent =
        parentIssue ??
        (nextParentId ? await this.taskService.findOneOrThrow(nextParentId, dto.orgId) : null);
      if (parent) updates.sprintId = parent.sprintId;
    }

    if (dto.storyPoints !== undefined) {
      updates.storyPoints =
        dto.storyPoints === null
          ? null
          : Math.max(
              0,
              Math.min(32767, Math.round(Number(dto.storyPoints))),
            );
    }

    if (Object.keys(updates).length > 0) {
      const oldSprintId = issue.sprintId ?? null;
      await this.issueRepo.update(
        dto.id,
        updates as QueryDeepPartialEntity<Issue>,
      );
      if (updates.assigneeId !== undefined) {
        this.emit('task.assigned', {
          taskId: issue.id,
          assigneeId: updates.assigneeId,
          orgId: dto.orgId,
          projectId: issue.projectId,
          assignedBy: dto.userId,
        });
      }
      this.emit('task.updated', {
        taskId: issue.id,
        orgId: dto.orgId,
        projectId: issue.projectId,
        title: issue.title,
        key: issue.key,
      });
      this.emit('issue.updated', {
        issueId: issue.id,
        projectId: issue.projectId,
        orgId: dto.orgId,
        userId: dto.userId,
      });
      if (updates.priority !== undefined) {
        const oldP = issue.priority;
        const newP = updates.priority as Issue['priority'];
        if (String(oldP) !== String(newP)) {
          this.emit('issue.priority_changed', {
            issueId: issue.id,
            projectId: issue.projectId,
            orgId: dto.orgId,
            fromPriority: oldP,
            toPriority: newP,
            userId: dto.userId,
          });
        }
      }
      await this.recordSprintScopeChangeIfActive({
        issue,
        oldSprintId,
        newSprintId:
          updates.sprintId !== undefined
            ? (updates.sprintId as string | null)
            : oldSprintId,
        userId: dto.userId,
        orgId: dto.orgId,
        authRole: dto.authRole,
      });
      if (updates.assigneeId !== undefined) {
        this.emitAssigneeChanged(
          issue,
          dto.orgId,
          dto.userId,
          issue.assigneeId,
          updates.assigneeId as string | null,
        );
      }
      await this.activity.record(issue.id, dto.userId, 'updated', {
        fields: Object.keys(updates),
      });
      if (updates.sprintId !== undefined) {
        await this.issueRepo.update(
          { parentId: issue.id },
          { sprintId: updates.sprintId as string | null },
        );
      }
    }

    return this.taskService.findOneOrThrow(dto.id, dto.orgId);
  }

  private async applyStatusAndFieldsUpdate(
    dto: UpdateIssueDto,
    issue: Issue,
    _jwtRole: string | undefined,
  ): Promise<Issue> {
    const to = dto.status!;
    const from = issue.status as IssueWorkflowStatus;
    const doneStatuses = await this.taskService.getDoneStatusesForProject(
      dto.userId,
      dto.orgId,
      issue.projectId,
      dto.authRole,
    );
    const fromIsDone = doneStatuses.has(String(from).toLowerCase());
    const toIsDone = doneStatuses.has(String(to).toLowerCase());
    await this.assertIssueNotInCompletedSprint(
      issue,
      dto.userId,
      dto.orgId,
      dto.authRole,
    );

    await this.taskService.assertProjectCapability(
      dto.userId,
      dto.orgId,
      issue.projectId,
      dto.authRole,
      'issue:transition',
    );
    const wf = await this.taskService.getWorkflowForProject(
      dto.userId,
      dto.orgId,
      issue.projectId,
      dto.authRole,
    );
    this.stateMachine.validateTransition(
      from,
      to,
      dto.role,
      dto.userId,
      issue,
      wf,
    );

    let parentIssue: Issue | null = null;
    if (dto.parentTaskId !== undefined && dto.parentTaskId !== null && dto.parentTaskId !== '') {
      parentIssue = await this.taskService.findOneOrThrow(dto.parentTaskId, dto.orgId);
      if (parentIssue.projectId !== issue.projectId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Subtask parent must belong to same project',
        });
      }
    }

    await this.dataSource.transaction(async (manager) => {
      const issueRepo = manager.getRepository(Issue);
      const updatePayload: Partial<Issue> = { status: to };

      const fields: Array<[keyof Issue, keyof UpdateIssueDto]> = [
        ['title', 'title'],
        ['description', 'description'],
        ['assigneeId', 'assigneeId'],
        ['priority', 'priority'],
        ['dueDate', 'dueDate'],
        ['parentId', 'parentTaskId'],
        ['issueType', 'issueType'],
      ];
      for (const [entityKey, payloadKey] of fields) {
        const val = dto[payloadKey];
        if (val === undefined) continue;
        let newVal: unknown = val;
        if (entityKey === 'priority') newVal = toIssuePriority(String(val));
        (updatePayload as Record<string, unknown>)[entityKey] = newVal;
      }
      if (dto.parentTaskId !== undefined) {
        if (dto.parentTaskId === null || dto.parentTaskId === '') {
          updatePayload.parentId = null;
        } else {
          updatePayload.parentId = parentIssue?.id ?? dto.parentTaskId;
        }
      }
      const nextIssueType = String(updatePayload.issueType ?? issue.issueType);
      const nextParentId = (updatePayload.parentId ?? issue.parentId) as
        | string
        | null;
      if (nextIssueType === 'subtask' && !nextParentId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Subtask requires parentTaskId',
        });
      }
      if (nextIssueType === 'epic' && nextParentId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Epic cannot be assigned as subtask',
        });
      }
      if (nextIssueType === 'subtask' && nextParentId) {
        const p =
          parentIssue ??
          (await this.taskService.findOneOrThrow(nextParentId, dto.orgId));
        this.assertValidSubtaskParent(p);
      }
      if (dto.estimatedHours !== undefined) {
        const sec = hoursToSeconds(dto.estimatedHours);
        updatePayload.originalEst = sec;
        updatePayload.remainingEst = Math.max(
          0,
          sec - (issue.timeLogged ?? 0),
        );
      }
      if (dto.tags !== undefined) {
        updatePayload.labels = Array.isArray(dto.tags) ? dto.tags : issue.labels;
      }

      if (dto.sprintId !== undefined) {
        if (dto.sprintId === null || dto.sprintId === '') {
          updatePayload.sprintId = null;
        } else {
          await this.assertSprintInProject(
            dto.sprintId,
            issue.projectId,
            dto.userId,
            dto.orgId,
            dto.authRole,
          );
          updatePayload.sprintId = dto.sprintId;
        }
      }
      if (nextIssueType === 'subtask' && nextParentId) {
        const p = parentIssue ?? (await this.taskService.findOneOrThrow(nextParentId, dto.orgId));
        updatePayload.sprintId = p.sprintId;
      }
      if (dto.storyPoints !== undefined) {
        updatePayload.storyPoints =
          dto.storyPoints === null
            ? null
            : Math.max(
                0,
                Math.min(32767, Math.round(Number(dto.storyPoints))),
              );
      }

      if (toIsDone) {
        updatePayload.completedAt = new Date();
        const resolution = (dto.resolution ?? '').trim();
        if (!resolution) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: 'Resolution is required when moving to DONE',
          });
        }
        updatePayload.resolution = resolution;
      } else if (fromIsDone) {
        updatePayload.completedAt = null;
        updatePayload.resolution = null;
      }

      await issueRepo.update(
        dto.id,
        updatePayload as QueryDeepPartialEntity<Issue>,
      );
      await this.taskService.recordStatusChangeTx(
        manager,
        dto.id,
        dto.userId,
        String(from),
        String(to),
      );
    });

    const fresh = await this.taskService.findOneOrThrow(dto.id, dto.orgId);
    if (
      dto.assigneeId !== undefined &&
      String(dto.assigneeId) !== String(issue.assigneeId)
    ) {
      this.emit('task.assigned', {
        taskId: issue.id,
        assigneeId: dto.assigneeId,
        orgId: dto.orgId,
        projectId: issue.projectId,
        assignedBy: dto.userId,
      });
    }
    this.emit('task.updated', {
      taskId: dto.id,
      orgId: dto.orgId,
      projectId: issue.projectId,
      title: issue.title,
      key: issue.key,
    });
    this.emit('issue.status_changed', {
      issueId: dto.id,
      projectId: issue.projectId,
      orgId: dto.orgId,
      fromStatus: from,
      toStatus: to,
      userId: dto.userId,
    });
    this.emit('task.status_changed', {
      taskId: dto.id,
      issueId: dto.id,
      projectId: issue.projectId,
      orgId: dto.orgId,
      fromStatus: from,
      toStatus: to,
      status: to,
      userId: dto.userId,
    });
    this.emit('issue.updated', {
      issueId: dto.id,
      projectId: issue.projectId,
      orgId: dto.orgId,
      userId: dto.userId,
    });
    this.emit('issue_updated', {
      issueId: dto.id,
      projectId: issue.projectId,
      orgId: dto.orgId,
      userId: dto.userId,
    });
    if (dto.priority !== undefined) {
      const newP = toIssuePriority(String(dto.priority));
      if (String(issue.priority) !== String(newP)) {
        this.emit('issue.priority_changed', {
          issueId: dto.id,
          projectId: issue.projectId,
          orgId: dto.orgId,
          fromPriority: issue.priority,
          toPriority: newP,
          userId: dto.userId,
        });
      }
    }
    if (dto.assigneeId !== undefined) {
      this.emitAssigneeChanged(
        issue,
        dto.orgId,
        dto.userId,
        issue.assigneeId,
        dto.assigneeId,
      );
    }
    await this.activity.record(dto.id, dto.userId, 'status_changed', {
      fromStatus: from,
      toStatus: to,
    });

    return fresh;
  }

  /** Status-only transition (CHANGE_STATUS handler). */
  async transitionIssue(
    id: string,
    to: IssueWorkflowStatus,
    userId: string,
    orgId: string,
    role: string | undefined,
    authRole: string | undefined,
    resolution?: string | null,
    transitionNote?: string | null,
  ): Promise<Issue> {
    const issue = await this.taskService.findOneOrThrow(id, orgId);
    await this.taskService.assertProjectMembership(
      userId,
      orgId,
      issue.projectId,
      authRole,
    );
    await this.assertIssueNotInCompletedSprint(
      issue,
      userId,
      orgId,
      authRole,
    );
    await this.taskService.assertProjectCapability(
      userId,
      orgId,
      issue.projectId,
      authRole,
      'issue:transition',
    );
    const wf = await this.taskService.getWorkflowForProject(
      userId,
      orgId,
      issue.projectId,
      authRole,
    );

    const from = issue.status as IssueWorkflowStatus;
    const doneStatuses = await this.taskService.getDoneStatusesForProject(
      userId,
      orgId,
      issue.projectId,
      authRole,
    );
    const fromIsDone = doneStatuses.has(String(from).toLowerCase());
    const toIsDone = doneStatuses.has(String(to).toLowerCase());
    this.stateMachine.validateTransition(from, to, role, userId, issue, wf);

    await this.dataSource.transaction(async (manager) => {
      const issueRepo = manager.getRepository(Issue);
      const updatePayload: Partial<Issue> = { status: to };
      if (toIsDone) {
        const nextResolution = (resolution ?? '').trim();
        updatePayload.completedAt = new Date();
        updatePayload.resolution = nextResolution || issue.resolution || 'Done';
      } else if (fromIsDone) {
        updatePayload.completedAt = null;
        updatePayload.resolution = null;
      }

      await issueRepo.update(
        id,
        updatePayload as QueryDeepPartialEntity<Issue>,
      );
      await this.taskService.recordStatusChangeTx(
        manager,
        id,
        userId,
        String(from),
        String(to),
        transitionNote,
      );
    });

    const fresh = await this.taskService.findOneOrThrow(id, orgId);
    this.emit('issue.status_changed', {
      issueId: id,
      projectId: issue.projectId,
      orgId,
      fromStatus: from,
      toStatus: to,
      userId,
    });
    this.emit('task.status_changed', {
      taskId: id,
      issueId: id,
      projectId: issue.projectId,
      orgId,
      fromStatus: from,
      toStatus: to,
      status: to,
      userId,
    });
    this.emit('issue.updated', {
      issueId: id,
      projectId: issue.projectId,
      orgId,
      userId,
    });
    this.emit('issue_updated', {
      issueId: id,
      projectId: issue.projectId,
      orgId,
      userId,
    });
    await this.activity.record(id, userId, 'status_changed', {
      fromStatus: from,
      toStatus: to,
    });
    return fresh;
  }

  private statusToEvent(
    from: IssueWorkflowStatus,
    to: IssueWorkflowStatus,
  ): string | null {
    if (to === 'cancelled') return 'task.cancelled';
    if (from === 'todo' && to === 'in_progress') return 'task.started';
    if (from === 'in_progress' && to === 'review') return 'task.in_review';
    if (to === 'done') return 'task.completed';
    if (from === 'review' && to === 'in_progress') return 'task.rejected';
    if (from === 'done' && to === 'in_progress') return 'task.reopened';
    return null;
  }

  emitTransitionSideEffects(
    from: IssueWorkflowStatus,
    to: IssueWorkflowStatus,
    payload: {
      issueId: string;
      userId: string;
      projectId: string;
      orgId?: string;
    },
  ): void {
    const event = this.statusToEvent(from, to);
    if (event)
      this.emit(event, {
        taskId: payload.issueId,
        userId: payload.userId,
        projectId: payload.projectId,
        ...(payload.orgId ? { orgId: payload.orgId } : {}),
      });
  }

  async rankIssue(
    id: string,
    newRank: number,
    sprintId: string | null | undefined,
    userId: string,
    orgId: string,
    expectedUpdatedAt?: string,
    authRole?: string,
  ): Promise<Issue> {
    const issue = await this.taskService.findOneOrThrow(id, orgId);
    if (expectedUpdatedAt) {
      const actual = issue.updatedAt?.toISOString?.();
      if (actual && actual !== expectedUpdatedAt) {
        throw new RpcException({
          code: 'CONFLICT',
          message: 'Issue was updated by another user. Refresh and retry.',
        });
      }
    }
    await this.taskService.assertProjectMembership(
      userId,
      orgId,
      issue.projectId,
      authRole,
    );
    const isExplicitSprintMove = sprintId !== undefined;
    if (!isExplicitSprintMove) {
      await this.assertIssueNotInCompletedSprint(
        issue,
        userId,
        orgId,
        authRole,
      );
    }
    await this.taskService.assertProjectCapability(
      userId,
      orgId,
      issue.projectId,
      authRole,
      'issue:reorder',
    );
    if (sprintId !== undefined && sprintId !== null && sprintId !== '') {
      await this.assertSprintInProject(
        sprintId,
        issue.projectId,
        userId,
        orgId,
        authRole,
      );
    }

    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Issue);
      const targetSprintId =
        sprintId !== undefined ? (sprintId ?? null) : issue.sprintId;
      const all = await repo.find({
        where: { projectId: issue.projectId, deletedAt: IsNull() },
        order: { rank: 'ASC' },
      });
      const sameSprint = all.filter(
        (x) => (x.sprintId ?? null) === (targetSprintId ?? null) && x.id !== id,
      );
      const idx = Math.max(0, Math.min(Math.floor(Number(newRank)), sameSprint.length));
      const left = idx > 0 ? sameSprint[idx - 1].rank : null;
      const right = idx < sameSprint.length ? sameSprint[idx].rank : null;
      const rank = rankBetween(left, right);
      await repo.update(id, {
        rank,
        sprintId: targetSprintId,
      });
    });

    await this.recordSprintScopeChangeIfActive({
      issue,
      oldSprintId: issue.sprintId ?? null,
      newSprintId: sprintId !== undefined ? (sprintId ?? null) : issue.sprintId,
      userId,
      orgId,
      authRole,
    });

    const ranked = await this.taskService.findOneOrThrow(id, orgId);
    await this.activity.record(id, userId, 'ranked', {
      rank: ranked.rank,
      sprintId: ranked.sprintId,
    });
    return ranked;
  }

  /** Legacy hook kept for compatibility; no-op in string rank mode. */
  async rebalanceRanksInProjectTx(
    manager: EntityManager,
    projectId: string,
  ): Promise<void> {
    void manager;
    void projectId;
  }

  private todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
  }

  async resolveActiveSprintId(
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<string | null> {
    const sprints = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST_SPRINTS, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => [] as { id: string; status?: string }[]);
    const list = Array.isArray(sprints) ? sprints : [];
    const active = list.find((s) => s.status === 'active');
    return active?.id ?? null;
  }

  /** JP-073 — epics in project with child counts, date roll-up, weighted progress. */
  async listEpicsForProject(projectId: string): Promise<Array<Record<string, unknown>>> {
    const epics = await this.issueRepo.find({
      where: { projectId, issueType: 'epic', deletedAt: IsNull() },
      order: { rank: 'ASC' },
    });
    const out: Array<Record<string, unknown>> = [];
    for (const e of epics) {
      const raw = await this.issueRepo
        .createQueryBuilder('i')
        .select('COUNT(*)', 'cnt')
        .addSelect(
          `COUNT(*) FILTER (WHERE LOWER(i.status) IN ('done','cancelled','closed','resolved'))`,
          'done_cnt',
        )
        .addSelect(
          `COALESCE(SUM(i.story_points) FILTER (WHERE i.issue_type <> 'subtask'),0)`,
          'pts',
        )
        .addSelect(
          `COALESCE(SUM(i.story_points) FILTER (
             WHERE i.issue_type <> 'subtask'
               AND LOWER(i.status) IN ('done','cancelled','closed','resolved')
           ),0)`,
          'pts_done',
        )
        .addSelect(`MIN(i.start_date)`, 'min_start')
        .addSelect(`MAX(i.due_date)`, 'max_due')
        .addSelect(
          `MIN(COALESCE(i.start_date, i.due_date))`,
          'min_any',
        )
        .addSelect(
          `MAX(COALESCE(i.due_date, i.start_date))`,
          'max_any',
        )
        .where('i.epic_id = :eid', { eid: e.id })
        .andWhere('i.deleted_at IS NULL')
        .getRawOne<{
          cnt: string;
          done_cnt: string;
          pts: string;
          pts_done: string;
          min_start: string | null;
          max_due: string | null;
          min_any: string | null;
          max_any: string | null;
        }>();

      const childCount = Number(raw?.cnt ?? 0);
      const doneCount = Number(raw?.done_cnt ?? 0);
      const storyPointsSum = Number(raw?.pts ?? 0);
      const storyPointsDone = Number(raw?.pts_done ?? 0);

      const rolledStart =
        (raw?.min_start as string | null) ??
        (raw?.min_any as string | null) ??
        null;
      const rolledDue =
        (raw?.max_due as string | null) ??
        (raw?.max_any as string | null) ??
        null;

      const explicitStart = e.startDate ?? null;
      const explicitDue = e.dueDate ?? null;
      const startDate = explicitStart ?? rolledStart;
      const dueDate = explicitDue ?? rolledDue;

      let dateSource: 'explicit' | 'rolled_up' | 'none' = 'none';
      if (explicitStart || explicitDue) {
        dateSource =
          (!explicitStart && !!rolledStart) || (!explicitDue && !!rolledDue)
            ? 'rolled_up'
            : 'explicit';
      } else if (rolledStart || rolledDue) {
        dateSource = 'rolled_up';
      }

      let progressPct = 0;
      if (storyPointsSum > 0) {
        progressPct = Math.round((storyPointsDone / storyPointsSum) * 100);
      } else if (childCount > 0) {
        progressPct = Math.round((doneCount / childCount) * 100);
      } else if (
        ['done', 'closed', 'resolved', 'cancelled'].includes(
          String(e.status).toLowerCase(),
        )
      ) {
        progressPct = 100;
      }

      const status = String(e.status);
      const statusLower = status.toLowerCase();
      const statusCategory =
        ['done', 'closed', 'resolved', 'cancelled'].includes(statusLower)
          ? 'done'
          : ['in_progress', 'in progress', 'review', 'in_review', 'testing'].includes(
                statusLower,
              )
            ? 'in_progress'
            : 'todo';

      out.push({
        ...this.toTaskLike(e),
        name: e.title,
        childIssueCount: childCount,
        childCount,
        doneCount,
        openCount: Math.max(0, childCount - doneCount),
        childStoryPointsTotal: storyPointsSum,
        storyPointsSum,
        storyPointsDone,
        progressPct,
        statusCategory,
        explicitStartDate: explicitStart,
        explicitDueDate: explicitDue,
        rolledStartDate: rolledStart,
        rolledDueDate: rolledDue,
        startDate,
        dueDate,
        dateSource,
      });
    }
    return out;
  }

  async getEpicWithRollup(
    epicId: string,
    orgId: string,
  ): Promise<Record<string, unknown>> {
    const epic = await this.taskService.findOneOrThrow(epicId, orgId);
    if (String(epic.issueType) !== 'epic') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Issue is not an epic',
      });
    }
    const list = await this.listEpicsForProject(epic.projectId);
    const found = list.find((row) => String(row.id) === epicId);
    return found ?? { ...this.toTaskLike(epic), name: epic.title };
  }

  async listEpicChildren(params: {
    epicId: string;
    orgId: string;
    page?: number;
    limit?: number;
  }): Promise<{
    data: Record<string, unknown>[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const epic = await this.taskService.findOneOrThrow(params.epicId, params.orgId);
    if (String(epic.issueType) !== 'epic') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Issue is not an epic',
      });
    }
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.max(1, Math.min(params.limit ?? 50, 100));
    const [issues, total] = await this.issueRepo.findAndCount({
      where: {
        epicId: params.epicId,
        organizationId: params.orgId,
        deletedAt: IsNull(),
      },
      order: { rank: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: issues.map((i) => this.toTaskLike(i)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  /** Returns issue ids that have an open blocker (source blocks target, source not done). */
  async blockedFlags(
    issueIds: string[],
    orgId: string,
  ): Promise<Record<string, boolean>> {
    const result: Record<string, boolean> = {};
    for (const id of issueIds) result[id] = false;
    if (!issueIds.length) return result;

    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT l.target_id AS id
      FROM issue_links l
      INNER JOIN issues src ON src.id = l.source_id
      INNER JOIN issues tgt ON tgt.id = l.target_id
      WHERE l.link_type = 'blocks'
        AND l.target_id = ANY($1::uuid[])
        AND tgt.organization_id = $2
        AND src.deleted_at IS NULL
        AND LOWER(src.status) NOT IN ('done', 'cancelled')
      `,
      [issueIds, orgId],
    );
    for (const row of rows as Array<{ id: string }>) {
      result[row.id] = true;
    }
    return result;
  }

  /**
   * JP-050 — move incomplete issues when completing a sprint (caller: project-svc before sprint = completed).
   */
  async resolveSprintIncompleteIssues(params: {
    sprintId: string;
    projectId: string;
    orgId: string;
    userId: string;
    strategy: 'backlog' | 'next_sprint' | 'keep';
    nextSprintId?: string | null;
    authRole?: string;
  }): Promise<{ moved: number }> {
    await this.taskService.assertProjectMembership(
      params.userId,
      params.orgId,
      params.projectId,
      params.authRole,
    );
    const issues = await this.issueRepo.find({
      where: {
        sprintId: params.sprintId,
        projectId: params.projectId,
        deletedAt: IsNull(),
      },
    });
    const terminal = await this.taskService.getDoneStatusesForProject(
      params.userId,
      params.orgId,
      params.projectId,
      params.authRole,
    );
    let moved = 0;
    for (const i of issues) {
      if (terminal.has(String(i.status).toLowerCase())) continue;
      if (params.strategy === 'keep') continue;
      if (params.strategy === 'backlog') {
        await this.issueRepo.update(i.id, { sprintId: null });
        moved++;
      } else if (
        params.strategy === 'next_sprint' &&
        params.nextSprintId
      ) {
        await this.issueRepo.update(i.id, { sprintId: params.nextSprintId });
        moved++;
      }
    }
    return { moved };
  }

  async searchIssues(params: {
    rwql?: string;
    /** When `rwql` is empty: title ILIKE fallback */
    q?: string;
    status?: string;
    assigneeId?: string;
    /** JP-074 — filter by fix version when not using RWQL */
    versionId?: string;
    projectId: string;
    orgId: string;
    userId: string;
    authRole?: string;
    page?: number;
    limit?: number;
    orderBy?: string;
  }): Promise<{ issues: Issue[]; total: number; page: number; limit: number }> {
    await this.taskService.assertProjectMembership(
      params.userId,
      params.orgId,
      params.projectId,
      params.authRole,
    );

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.max(1, Math.min(params.limit ?? 20, 100));
    const skip = (page - 1) * limit;

    const activeSprintId = await this.resolveActiveSprintId(
      params.projectId,
      params.userId,
      params.orgId,
      params.authRole,
    );

    const ctx: RwqlContext = {
      userId: params.userId,
      projectId: params.projectId,
      activeSprintId,
      today: this.todayUtc(),
    };

    const { wherePart, orderPart } = splitRwqlWhereAndOrder(params.rwql ?? '');

    const qb = this.issueRepo
      .createQueryBuilder('i')
      .where('i.project_id = :projectId', { projectId: params.projectId })
      .andWhere('i.deleted_at IS NULL');

    if (wherePart.trim()) {
      applyRwqlWhere(qb, wherePart, ctx);
    } else {
      if (params.q?.trim()) {
        qb.andWhere('i.title ILIKE :titleq', {
          titleq: `%${params.q.trim()}%`,
        });
      }
      if (params.status)
        qb.andWhere('i.status = :legacySt', { legacySt: params.status });
      if (params.assigneeId !== undefined) {
        if (params.assigneeId === '') qb.andWhere('i.assignee_id IS NULL');
        else
          qb.andWhere('i.assignee_id = :legacyAsg', {
            legacyAsg: params.assigneeId,
          });
      }
      if (params.versionId !== undefined) {
        if (params.versionId === '')
          qb.andWhere('i.version_id IS NULL');
        else
          qb.andWhere('i.version_id = :legacyVer', {
            legacyVer: params.versionId,
          });
      }
    }
    applyRwqlOrder(qb, orderPart, params.orderBy);

    const [issues, total] = await qb
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return { issues, total, page, limit };
  }

  async logWork(params: {
    issueId: string;
    userId: string;
    orgId: string;
    timeSpent: number;
    comment?: string;
    loggedDate?: string;
    source?: string;
    authRole?: string;
  }): Promise<Worklog> {
    const issue = await this.taskService.findOneOrThrow(params.issueId, params.orgId);
    await this.taskService.assertProjectMembership(
      params.userId,
      params.orgId,
      issue.projectId,
      params.authRole,
    );
    await this.taskService.assertProjectCapability(
      params.userId,
      params.orgId,
      issue.projectId,
      params.authRole,
      'time:log',
    );

    const source = params.source ?? 'manual';
    if (!WORKLOG_SOURCES.includes(source as (typeof WORKLOG_SOURCES)[number])) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid worklog source',
      });
    }

    const loggedDate =
      params.loggedDate ?? new Date().toISOString().slice(0, 10);
    const locked = await this.worklogLockRepo
      .createQueryBuilder('l')
      .where('l.organization_id = :orgId', { orgId: params.orgId })
      .andWhere('l.user_id = :userId', { userId: params.userId })
      .andWhere('l.from_date <= :d', { d: loggedDate })
      .andWhere('l.to_date >= :d', { d: loggedDate })
      .getOne();
    if (locked) {
      throw new RpcException({
        code: 'TIMESHEET_LOCKED',
        message:
          'Worklogs are locked for this date because the timesheet period is approved',
      });
    }

    let created!: Worklog;
    await this.dataSource.transaction(async (manager) => {
      const wl = manager.getRepository(Worklog);
      const ir = manager.getRepository(Issue);
      created = await wl.save(
        wl.create({
          issueId: params.issueId,
          userId: params.userId,
          timeSpent: params.timeSpent,
          loggedDate,
          comment: params.comment ?? null,
          source,
        }),
      );
      const nextLogged = (issue.timeLogged ?? 0) + params.timeSpent;
      const rem = Math.max(0, (issue.originalEst ?? 0) - nextLogged);
      await ir.update(params.issueId, {
        timeLogged: nextLogged,
        remainingEst: rem,
      });
    });
    return created;
  }

  /** Story points and counts for sprint planning / progress UI. */
  async getSprintStats(
    projectId: string,
    sprintId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<{
    issueCount: number;
    completedIssueCount: number;
    totalStoryPoints: number;
    completedStoryPoints: number;
  }> {
    await this.taskService.assertProjectMembership(
      userId,
      orgId,
      projectId,
      authRole,
    );
    await this.assertSprintInProject(
      sprintId,
      projectId,
      userId,
      orgId,
      authRole,
    );
    const issues = await this.issueRepo.find({
      where: { projectId, sprintId, deletedAt: IsNull() },
    });
    const terminal = await this.taskService.getDoneStatusesForProject(
      userId,
      orgId,
      projectId,
      authRole,
    );
    let totalStoryPoints = 0;
    let completedStoryPoints = 0;
    let completedIssueCount = 0;
    for (const i of issues) {
      const sp = i.storyPoints ?? 0;
      totalStoryPoints += sp;
      if (terminal.has(String(i.status).toLowerCase())) {
        completedIssueCount += 1;
        completedStoryPoints += sp;
      }
    }
    return {
      issueCount: issues.length,
      completedIssueCount,
      totalStoryPoints,
      completedStoryPoints,
    };
  }
}

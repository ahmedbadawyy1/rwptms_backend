import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import { Issue, IssueLink, IssueStatusHistory } from '../entities';
import type { IssueWorkflowStatus } from '../constants/issue.enums';
import type {
  ProjectCapability,
  ProjectCapabilityResource,
  WorkflowConfigV1,
  WorkflowConfigV2,
} from '@rwptms/shared';
import { NATS_PATTERNS } from '@rwptms/shared';

/** Column names created by default in project-svc (position 1..4) */
const STATUS_COLUMN_NAMES: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'Review',
  done: 'Done',
  cancelled: 'Cancelled',
};

const COLUMN_NAME_TO_STATUS: Record<string, IssueWorkflowStatus> = {
  Backlog: 'backlog',
  'To Do': 'todo',
  'In Progress': 'in_progress',
  Review: 'review',
  Done: 'done',
};

@Injectable()
export class TaskService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Issue) private readonly issueRepo: Repository<Issue>,
    @InjectRepository(IssueStatusHistory)
    private readonly statusHistoryRepo: Repository<IssueStatusHistory>,
    @InjectRepository(IssueLink) private readonly linkRepo: Repository<IssueLink>,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
  ) {}

  async getColumnsForProject(
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
      mappedStatusIds?: string[];
    }>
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
      mappedStatusIds?: string[];
    }>;
  }

  async getBoardForProject(
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<{
    wipLimits?: Record<string, unknown> | null;
  } | null> {
    const board = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BOARD, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null);
    if (!board || typeof board !== 'object') return null;
    return board as { wipLimits?: Record<string, unknown> | null };
  }

  async getProjectMeta(
    projectId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<{ organizationId: string; key: string }> {
    const result = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId,
        orgId,
        id: projectId,
        authRole,
      }),
    );
    const organizationId = (result as { organizationId?: string })
      ?.organizationId;
    const key = (result as { key?: string })?.key;
    if (!organizationId || !key) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project metadata incomplete',
      });
    }
    return { organizationId, key };
  }

  async resolveStatusFromColumnId(
    projectId: string,
    columnId: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<IssueWorkflowStatus> {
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
    const byName = COLUMN_NAME_TO_STATUS[col.name];
    if (byName) return byName;
    const ordered = [...columns]
      .filter((c) => !c.isDoneCol)
      .sort((a, b) => a.position - b.position);
    const idx = ordered.findIndex((c) => c.id === columnId);
    if (idx <= 0) return 'todo';
    if (idx === 1) return 'in_progress';
    return 'review';
  }

  async resolveColumnIdForStatus(
    projectId: string,
    status: IssueWorkflowStatus,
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
      const doneCol =
        columns.find((c) => c.isDoneCol) ?? columns[columns.length - 1];
      return doneCol.id;
    }
    const name = STATUS_COLUMN_NAMES[status];
    let col = columns.find((c) => c.name === name);
    if (!col) {
      const order = ['todo', 'in_progress', 'review'] as const;
      const idx = order.indexOf(status as (typeof order)[number]);
      if (idx >= 0) {
        const sorted = [...columns]
          .filter((c) => !c.isDoneCol)
          .sort((a, b) => a.position - b.position);
        col = sorted[idx];
      }
    }
    if (!col)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `No column for status ${status}`,
      });
    return col.id;
  }

  /** Resolve column id for an issue status using pre-fetched board columns (no NATS). */
  resolveColumnIdForStatusWithColumns(
    status: IssueWorkflowStatus,
    columns: Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
    }>,
  ): string {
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
      const doneCol =
        columns.find((c) => c.isDoneCol) ?? columns[columns.length - 1];
      return doneCol.id;
    }
    const name = STATUS_COLUMN_NAMES[status];
    let col = columns.find((c) => c.name === name);
    if (!col) {
      const order = ['todo', 'in_progress', 'review'] as const;
      const idx = order.indexOf(status as (typeof order)[number]);
      if (idx >= 0) {
        const sorted = [...columns]
          .filter((c) => !c.isDoneCol)
          .sort((a, b) => a.position - b.position);
        col = sorted[idx];
      }
    }
    if (!col)
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `No column for status ${status}`,
      });
    return col.id;
  }

  resolveStatusFromColumnIdWithColumns(
    columnId: string,
    columns: Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
    }>,
  ): IssueWorkflowStatus {
    const col = columns.find((c) => c.id === columnId);
    if (!col)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Column not found',
      });
    if (col.isDoneCol) return 'done';
    const byName = COLUMN_NAME_TO_STATUS[col.name];
    if (byName) return byName;
    const ordered = [...columns]
      .filter((c) => !c.isDoneCol)
      .sort((a, b) => a.position - b.position);
    const idx = ordered.findIndex((c) => c.id === columnId);
    if (idx <= 0) return 'todo';
    if (idx === 1) return 'in_progress';
    return 'review';
  }

  /** Map workflow status string (from DB) to kanban column id. */
  columnIdForIssueStatusString(
    status: string,
    columns: Array<{
      id: string;
      name: string;
      position: number;
      isDoneCol: boolean;
    }>,
  ): string | null {
    try {
      return this.resolveColumnIdForStatusWithColumns(
        status as IssueWorkflowStatus,
        columns,
      );
    } catch {
      return null;
    }
  }

  /** §15.4 — status history row (append-only). */
  async recordStatusChange(
    issueId: string,
    changedBy: string,
    fromStatus: string | null,
    toStatus: string,
    transitionNote?: string | null,
  ): Promise<void> {
    await this.statusHistoryRepo.insert({
      issueId,
      changedBy,
      fromStatus,
      toStatus,
      transitionNote: transitionNote?.trim() || null,
    });
  }

  async recordStatusChangeTx(
    manager: EntityManager,
    issueId: string,
    changedBy: string,
    fromStatus: string | null,
    toStatus: string,
    transitionNote?: string | null,
  ): Promise<void> {
    await manager.getRepository(IssueStatusHistory).insert({
      issueId,
      changedBy,
      fromStatus,
      toStatus,
      transitionNote: transitionNote?.trim() || null,
    });
  }

  async findOneOrThrow(
    id: string,
    orgId: string,
    projectId?: string,
  ): Promise<Issue> {
    if (!orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'organizationId is required',
      });
    }
    const where: { id: string; organizationId: string; projectId?: string } = {
      id,
      organizationId: orgId,
    };
    if (projectId) where.projectId = projectId;
    const issue = await this.issueRepo.findOne({ where });
    if (!issue)
      throw new RpcException({ code: 'NOT_FOUND', message: 'Issue not found' });
    return issue;
  }

  async assertProjectCapability(
    userId: string,
    orgId: string,
    projectId: string,
    authRole: string | undefined,
    capability: ProjectCapability,
    resource?: ProjectCapabilityResource,
  ): Promise<void> {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.CHECK_CAPABILITY, {
        userId,
        orgId,
        projectId,
        authRole,
        capability,
        resource,
      }),
    );
  }

  async getWorkflowForProject(
    userId: string,
    orgId: string,
    projectId: string,
    authRole?: string,
  ): Promise<WorkflowConfigV1> {
    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_WORKFLOW, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null);
    const wf = (res as { workflow?: WorkflowConfigV1 } | null)?.workflow;
    return wf ?? {
      version: 1,
      transitions: {
        backlog: ['todo', 'in_progress', 'cancelled'],
        todo: ['in_progress', 'cancelled'],
        in_progress: ['review', 'done', 'cancelled'],
        review: ['in_progress', 'done', 'cancelled'],
        done: ['in_progress'],
        cancelled: [],
      },
    };
  }

  async getWorkflowV2ForProject(
    userId: string,
    orgId: string,
    projectId: string,
    authRole?: string,
  ): Promise<WorkflowConfigV2 | null> {
    const res = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_WORKFLOW, {
        userId,
        orgId,
        projectId,
        authRole,
      }),
    ).catch(() => null);
    return (res as { workflowV2?: WorkflowConfigV2 } | null)?.workflowV2 ?? null;
  }

  async getDoneStatusesForProject(
    userId: string,
    orgId: string,
    projectId: string,
    authRole?: string,
  ): Promise<Set<string>> {
    const wf2 = await this.getWorkflowV2ForProject(
      userId,
      orgId,
      projectId,
      authRole,
    );
    if (!wf2?.statuses?.length) return new Set(['done', 'cancelled']);
    const done = new Set(
      wf2.statuses
        .filter((s) => s.category === 'DONE')
        .map((s) => String(s.key).toLowerCase()),
    );
    return done.size ? done : new Set(['done', 'cancelled']);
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

  /**
   * D blocks T stored as source_id=D, target_id=T, link_type=blocks.
   * Cycle if dependsOnId can reach taskId by following "depends on" edges
   * (source where target=cur).
   */
  async wouldCreateCycle(taskId: string, dependsOnId: string): Promise<boolean> {
    if (taskId === dependsOnId) return true;
    const queue = [dependsOnId];
    const visited = new Set<string>([dependsOnId]);
    while (queue.length) {
      const cur = queue.shift()!;
      const deps = await this.linkRepo.find({
        where: { targetId: cur, linkType: 'blocks' },
      });
      for (const l of deps) {
        if (l.sourceId === taskId) return true;
        if (!visited.has(l.sourceId)) {
          visited.add(l.sourceId);
          queue.push(l.sourceId);
        }
      }
    }
    return false;
  }

  /** Map issue.status → kanban column id for project-svc board. */
  async resolveColumnIdForIssueStatus(
    projectId: string,
    status: string,
    userId: string,
    orgId: string,
    authRole?: string,
  ): Promise<string | null> {
    try {
      return await this.resolveColumnIdForStatus(
        projectId,
        status as IssueWorkflowStatus,
        userId,
        orgId,
        authRole,
      );
    } catch {
      return null;
    }
  }
}

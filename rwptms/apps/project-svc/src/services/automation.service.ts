import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { Queue } from 'bullmq';
import { NATS_PATTERNS } from '@rwptms/shared';
import { AutomationRule } from '../entities/automation-rule.entity';
import { Project } from '../entities/project.entity';
import { AutomationTrigger } from '../constants/automation';

export type IssueSnapshot = Record<string, unknown>;

export type AutomationJobPayload = {
  ruleId: string;
  orgId: string;
  projectId: string;
  issueId?: string;
  sprintId?: string;
  actorUserId?: string;
  triggerContext?: Record<string, unknown>;
};

const QUEUE_NAME = 'automation';

@Injectable()
export class AutomationService {
  private readonly logger = new Logger(AutomationService.name);

  constructor(
    @InjectRepository(AutomationRule)
    private readonly ruleRepo: Repository<AutomationRule>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('AUTOMATION_QUEUE') private readonly queue: Queue,
  ) {}

  static queueName(): string {
    return QUEUE_NAME;
  }

  async listRules(projectId: string): Promise<AutomationRule[]> {
    return this.ruleRepo.find({
      where: { projectId },
      order: { name: 'ASC' },
    });
  }

  async setRuleActive(
    projectId: string,
    ruleId: string,
    isActive: boolean,
  ): Promise<AutomationRule | null> {
    const rule = await this.ruleRepo.findOne({
      where: { id: ruleId, projectId },
    });
    if (!rule) return null;
    rule.isActive = isActive;
    return this.ruleRepo.save(rule);
  }

  /** §10 — evaluate condition against a denormalized issue snapshot. */
  evaluateRule(rule: AutomationRule, snapshot: IssueSnapshot): boolean {
    const cfg = rule.conditionConfig ?? {};
    switch (rule.conditionType) {
      case 'always':
        return true;
      case 'issue_type':
        return (
          String(snapshot.issueType ?? '').toLowerCase() ===
          String((cfg as { value?: string }).value ?? '').toLowerCase()
        );
      case 'priority_in': {
        const vals = (cfg as { values?: string[] }).values ?? [];
        return vals.includes(String(snapshot.priority ?? ''));
      }
      case 'status_is':
        return String(snapshot.status ?? '') === String((cfg as { value?: string }).value ?? '');
      case 'to_status': {
        const to =
          String(
            (snapshot.triggerContext as { toStatus?: string } | undefined)
              ?.toStatus ?? '',
          ) || String((snapshot as { status?: string }).status ?? '');
        return to === String((cfg as { value?: string }).value ?? '');
      }
      case 'story_points_empty':
        return snapshot.storyPoints == null || snapshot.storyPoints === '';
      case 'comment_contains': {
        const needle = String((cfg as { value?: string }).value ?? '').toLowerCase();
        const hay = String(
          (snapshot.triggerContext as { contentPreview?: string } | undefined)
            ?.contentPreview ?? '',
        ).toLowerCase();
        return needle.length > 0 && hay.includes(needle);
      }
      case 'compound': {
        const parts = (cfg as { all?: Array<Record<string, unknown>> }).all ?? [];
        for (const p of parts) {
          const pt = String(p.type ?? '');
          if (pt === 'issue_type') {
            if (
              String(snapshot.issueType ?? '').toLowerCase() !==
              String((p as { value?: string }).value ?? '').toLowerCase()
            )
              return false;
          } else if (pt === 'to_status') {
            const to = String(
              (snapshot.triggerContext as { toStatus?: string } | undefined)
                ?.toStatus ?? '',
            );
            if (to !== String((p as { value?: string }).value ?? '')) return false;
          } else if (pt === 'comment_contains') {
            const needle = String((p as { value?: string }).value ?? '').toLowerCase();
            const hay = String(
              (snapshot.triggerContext as { contentPreview?: string } | undefined)
                ?.contentPreview ?? '',
            ).toLowerCase();
            if (!needle || !hay.includes(needle)) return false;
          }
        }
        return true;
      }
      default:
        return false;
    }
  }

  /**
   * Enqueue one job per matching active rule (worker loads issue + evaluates again).
   */
  async queueForTrigger(
    triggerType: string,
    ctx: {
      projectId: string;
      orgId: string;
      issueId?: string;
      sprintId?: string;
      actorUserId?: string;
      triggerContext?: Record<string, unknown>;
    },
  ): Promise<void> {
    const rules = await this.ruleRepo.find({
      where: {
        projectId: ctx.projectId,
        triggerType,
        isActive: true,
      },
    });
    const delayBase = 0;
    for (const rule of rules) {
      const delay = delayBase + Number(rule.triggerConfig?.delayMs ?? 0);
      await this.queue.add(
        'run',
        {
          ruleId: rule.id,
          orgId: ctx.orgId,
          projectId: ctx.projectId,
          issueId: ctx.issueId,
          sprintId: ctx.sprintId,
          actorUserId: ctx.actorUserId,
          triggerContext: ctx.triggerContext,
        } satisfies AutomationJobPayload,
        { delay, removeOnComplete: 100, removeOnFail: 50 },
      );
    }
  }

  async queueRule(
    ruleId: string,
    issueId: string | undefined,
    orgId: string,
    projectId: string,
    actorUserId?: string,
    delayMs = 0,
  ): Promise<void> {
    await this.queue.add(
      'run',
      {
        ruleId,
        issueId,
        orgId,
        projectId,
        actorUserId,
      } satisfies AutomationJobPayload,
      { delay: delayMs, removeOnComplete: 100, removeOnFail: 50 },
    );
  }

  async processJob(data: AutomationJobPayload): Promise<void> {
    const rule = await this.ruleRepo.findOne({ where: { id: data.ruleId } });
    if (!rule || !rule.isActive) return;

    const project = await this.projectRepo.findOne({
      where: { id: data.projectId },
    });
    if (!project) return;

    const actor =
      data.actorUserId ?? project.leadId ?? project.createdBy;

    let snapshot: IssueSnapshot = {
      ...(data.triggerContext ?? {}),
      triggerContext: data.triggerContext,
    };

    if (data.issueId) {
      try {
        const issue = await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.GET_BY_ID, {
            userId: actor,
            orgId: data.orgId,
            id: data.issueId,
          }),
        );
        if (!issue || (issue as { code?: string }).code === 'NOT_FOUND') {
          this.logger.warn(`Automation: issue ${data.issueId} not found`);
          return;
        }
        snapshot = {
          ...(issue as Record<string, unknown>),
          ...snapshot,
          triggerContext: data.triggerContext,
        };
      } catch (e) {
        this.logger.warn(`Automation GET_BY_ID failed: ${String(e)}`);
        return;
      }
    }

    if (!this.evaluateRule(rule, snapshot)) return;

    await this.executeAction(rule, snapshot, project, data);
  }

  /** §10.3 — execute action for a rule. */
  async executeAction(
    rule: AutomationRule,
    issue: IssueSnapshot,
    project: Project,
    job: AutomationJobPayload,
  ): Promise<void> {
    const cfg = rule.actionConfig ?? {};
    const actor = job.actorUserId ?? project.leadId ?? project.createdBy;

    switch (rule.actionType) {
      case 'assign_project_lead': {
        if (!project.leadId || !issue.id) break;
        await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.ASSIGN_ISSUE, {
            userId: actor,
            orgId: job.orgId,
            id: String(issue.id),
            assigneeId: project.leadId,
            authRole: 'manager',
          }),
        ).catch(() => undefined);
        break;
      }
      case 'notify':
      case 'notify_sprint_assignees': {
        const audience =
          (cfg as { audience?: string }).audience ?? 'assignees';
        const targetUserIds: string[] = [];
        const assigneeId = issue.assigneeId ?? issue.assignee_id;
        if (
          audience === 'assignees' ||
          audience === 'assignee' ||
          rule.actionType === 'notify_sprint_assignees'
        ) {
          if (assigneeId) targetUserIds.push(String(assigneeId));
        }
        if (
          audience === 'lead' ||
          audience === 'project_lead' ||
          audience === 'all'
        ) {
          if (project.leadId) targetUserIds.push(project.leadId);
        }
        if (audience === 'all' && assigneeId) {
          targetUserIds.push(String(assigneeId));
        }
        this.eventClient.emit('automation.notify', {
          orgId: job.orgId,
          projectId: project.id,
          issueId: issue.id,
          sprintId: job.sprintId,
          audience,
          title: (cfg as { title?: string }).title ?? rule.name,
          ruleName: rule.name,
          targetUserIds: [...new Set(targetUserIds.filter(Boolean))],
        });
        break;
      }
      case 'change_status': {
        const st = (cfg as { status?: string }).status;
        if (!st || !issue.id) break;
        await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.CHANGE_STATUS, {
            userId: actor,
            orgId: job.orgId,
            id: String(issue.id),
            status: st,
            authRole: 'manager',
          }),
        ).catch(() => undefined);
        break;
      }
      case 'close_child_issues': {
        const targetStatus = (cfg as { status?: string }).status ?? 'done';
        if (!issue.id) break;
        const ids = await this.findChildIssueIds(
          String(issue.id),
          String(issue.projectId ?? job.projectId),
          actor,
          job.orgId,
        );
        if (ids.length === 0) break;
        await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.BULK_UPDATE_ISSUES, {
            userId: actor,
            orgId: job.orgId,
            issueIds: ids,
            updates: { status: targetStatus },
            authRole: 'manager',
          }),
        ).catch(() => undefined);
        break;
      }
      case 'remove_blocking_links': {
        if (!issue.id) break;
        const deps = (await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.GET_BY_ID, {
            userId: actor,
            orgId: job.orgId,
            id: String(issue.id),
          }),
        ).catch(() => null)) as { dependencies?: Array<{ id: string }> } | null;
        const list = deps?.dependencies ?? [];
        for (const d of list) {
          await firstValueFrom(
            this.taskClient.send(NATS_PATTERNS.TASK.DELETE_DEPENDENCY, {
              userId: actor,
              orgId: job.orgId,
              taskId: String(issue.id),
              depId: d.id,
              authRole: 'manager',
            }),
          ).catch(() => undefined);
        }
        break;
      }
      case 'webhook': {
        const url = (cfg as { url?: string }).url;
        if (!url) break;
        await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rule: rule.name, issue }),
        }).catch(() => undefined);
        break;
      }
      case 'add_comment': {
        const body =
          (cfg as { body?: string }).body ??
          (cfg as { text?: string }).text ??
          (cfg as { content?: string }).content;
        if (!body?.trim() || !issue.id) break;
        await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.ADD_COMMENT, {
            userId: actor,
            orgId: job.orgId,
            taskId: String(issue.id),
            id: String(issue.id),
            content: body.trim(),
            authRole: 'manager',
          }),
        ).catch(() => undefined);
        break;
      }
      case 'create_sub_task': {
        const title = (cfg as { title?: string }).title ?? 'Sub-task';
        const columnId = String((issue as { columnId?: string }).columnId ?? '');
        const pid = String(issue.projectId ?? job.projectId);
        if (!columnId || !issue.id) break;
        await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.CREATE, {
            userId: actor,
            orgId: job.orgId,
            projectId: pid,
            columnId,
            title,
            parentTaskId: String(issue.id),
            issueType: 'subtask',
            authRole: 'manager',
          }),
        ).catch(() => undefined);
        break;
      }
      default:
        this.logger.warn(`Unknown action_type ${rule.actionType}`);
    }
  }

  /** JP-083 — validate trigger/condition/action ids before persisting rules. */
  validateRuleDefinition(rule: {
    triggerType?: string;
    conditionType?: string;
    actionType?: string;
  }): string[] {
    const errors: string[] = [];
    const triggers = new Set<string>(Object.values(AutomationTrigger));
    const conditions = new Set([
      'always',
      'issue_type',
      'priority_in',
      'status_is',
      'to_status',
      'story_points_empty',
      'compound',
      'comment_contains',
    ]);
    const actions = new Set([
      'assign_project_lead',
      'notify',
      'notify_sprint_assignees',
      'change_status',
      'close_child_issues',
      'remove_blocking_links',
      'webhook',
      'add_comment',
      'create_sub_task',
    ]);
    if (!rule.triggerType || !triggers.has(rule.triggerType)) {
      errors.push(`invalid trigger_type: ${rule.triggerType ?? '(missing)'}`);
    }
    if (!rule.conditionType || !conditions.has(rule.conditionType)) {
      errors.push(`invalid condition_type: ${rule.conditionType ?? '(missing)'}`);
    }
    if (!rule.actionType || !actions.has(rule.actionType)) {
      errors.push(`invalid action_type: ${rule.actionType ?? '(missing)'}`);
    }
    return errors;
  }

  private async findChildIssueIds(
    parentIssueId: string,
    projectId: string,
    actorUserId: string,
    orgId: string,
  ): Promise<string[]> {
    const res = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST, {
        userId: actorUserId,
        orgId,
        projectId,
        page: 1,
        limit: 500,
      }),
    ).catch(() => null);
    const data = (res as { data?: Array<{ parentTaskId?: string; id?: string }> })
      ?.data;
    if (!data) return [];
    return data
      .filter((row) => row.parentTaskId === parentIssueId)
      .map((row) => String(row.id))
      .filter(Boolean);
  }
}

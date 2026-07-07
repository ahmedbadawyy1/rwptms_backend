import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Issue } from './entities';
import { IssueSequenceService } from './services/issue-sequence.service';

type RecurrenceRule = {
  frequency?: 'daily' | 'weekly' | 'monthly';
  interval?: number;
  until?: string;
  count?: number;
};

@Injectable()
export class TaskRecurrenceCron {
  private readonly logger = new Logger(TaskRecurrenceCron.name);

  constructor(
    @InjectRepository(Issue) private readonly issueRepo: Repository<Issue>,
    private readonly issueSequenceService: IssueSequenceService,
  ) {}

  /** Daily at 02:00 UTC — spawn next recurring issue instances. */
  @Cron('0 2 * * *')
  async spawnRecurringIssues(): Promise<void> {
    const templates = await this.issueRepo.find({
      where: {
        recurrenceRule: Not(IsNull()),
        recurrenceParentId: IsNull(),
        deletedAt: IsNull(),
      },
    });
    let spawned = 0;
    for (const template of templates) {
      try {
        if (await this.spawnNextIfDue(template)) spawned += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Recurrence spawn failed for ${template.id}: ${msg}`);
      }
    }
    if (spawned > 0) {
      this.logger.log(`Spawned ${spawned} recurring issue instance(s)`);
    }
  }

  private async spawnNextIfDue(template: Issue): Promise<boolean> {
    const rule = template.recurrenceRule as RecurrenceRule | null;
    if (!rule?.frequency) return false;

    const today = new Date().toISOString().slice(0, 10);
    if (rule.until && today > rule.until) return false;

    const children = await this.issueRepo.find({
      where: { recurrenceParentId: template.id },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const childCount = await this.issueRepo.count({
      where: { recurrenceParentId: template.id },
    });
    if (rule.count != null && childCount >= rule.count) return false;

    const lastDate =
      children[0]?.dueDate ?? children[0]?.startDate ?? template.dueDate ?? template.startDate;
    if (!lastDate) return false;

    const nextDate = this.addInterval(lastDate, rule.frequency, rule.interval ?? 1);
    if (nextDate > today) return false;

    const n = await this.issueSequenceService.allocateNextNumber(template.projectId);
    const keyPrefix = template.key.replace(/-\d+$/, '');
    const issueKey = `${keyPrefix}-${n}`;

    await this.issueRepo.save(
      this.issueRepo.create({
        projectId: template.projectId,
        organizationId: template.organizationId,
        key: issueKey,
        title: template.title,
        description: template.description,
        issueType: template.issueType,
        status: 'Backlog',
        priority: template.priority,
        assigneeId: template.assigneeId,
        reporterId: template.reporterId,
        epicId: template.epicId,
        versionId: template.versionId,
        parentId: template.parentId,
        sprintId: null,
        storyPoints: template.storyPoints,
        originalEst: template.originalEst,
        remainingEst: template.remainingEst,
        timeLogged: 0,
        rank: template.rank,
        startDate: nextDate,
        dueDate: nextDate,
        labels: template.labels,
        customFields: template.customFields,
        recurrenceParentId: template.id,
        recurrenceRule: null,
        startedAt: null,
        completedAt: null,
        resolution: null,
        createdBy: template.createdBy,
        deletedAt: null,
      }),
    );
    return true;
  }

  private addInterval(
    dateStr: string,
    frequency: 'daily' | 'weekly' | 'monthly',
    interval: number,
  ): string {
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (frequency === 'daily') d.setUTCDate(d.getUTCDate() + interval);
    else if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + interval * 7);
    else d.setUTCMonth(d.getUTCMonth() + interval);
    return d.toISOString().slice(0, 10);
  }
}

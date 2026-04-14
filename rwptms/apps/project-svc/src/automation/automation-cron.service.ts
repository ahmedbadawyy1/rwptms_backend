import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ClientProxy } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Project } from '../entities/project.entity';
import { AutomationService } from '../services/automation.service';
import { AutomationTrigger } from '../constants/automation';

/**
 * §10.1 — Due date approaching (daily 08:00) via task-svc candidates.
 */
@Injectable()
export class AutomationCronService {
  private readonly logger = new Logger(AutomationCronService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    private readonly automation: AutomationService,
  ) {}

  /** Daily 08:00 — due tomorrow + overdue (§10.1) */
  @Cron('0 8 * * *')
  async automationDailySweep(): Promise<void> {
    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const dueOn = tomorrow.toISOString().slice(0, 10);

    const projects = await this.projectRepo.find({
      select: ['id', 'organizationId'],
    });

    for (const p of projects) {
      try {
        const dueRows = await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.AUTOMATION_CANDIDATES, {
            projectId: p.id,
            orgId: p.organizationId,
            dueOn,
            kind: 'due_tomorrow',
          }),
        ).catch(() => ({ issues: [] as { id: string }[] }));

        const dueIssues =
          (dueRows as { issues?: { id: string }[] })?.issues ?? [];
        for (const issue of dueIssues) {
          await this.automation.queueForTrigger(
            AutomationTrigger.DUE_DATE_APPROACHING,
            {
              projectId: p.id,
              orgId: p.organizationId,
              issueId: issue.id,
            },
          );
        }

        const odRows = await firstValueFrom(
          this.taskClient.send(NATS_PATTERNS.TASK.AUTOMATION_CANDIDATES, {
            projectId: p.id,
            orgId: p.organizationId,
            kind: 'overdue',
          }),
        ).catch(() => ({ issues: [] as { id: string }[] }));

        const overdueIssues =
          (odRows as { issues?: { id: string }[] })?.issues ?? [];
        for (const issue of overdueIssues) {
          await this.automation.queueForTrigger(
            AutomationTrigger.ISSUE_OVERDUE,
            {
              projectId: p.id,
              orgId: p.organizationId,
              issueId: issue.id,
            },
          );
        }
      } catch (e) {
        this.logger.warn(`automationDailySweep project ${p.id}: ${String(e)}`);
      }
    }
  }
}

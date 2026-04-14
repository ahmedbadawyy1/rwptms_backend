import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AutomationRule } from '../entities/automation-rule.entity';
import {
  AutomationTemplateKey,
  AutomationTrigger,
} from '../constants/automation';
import { AutomationService } from './automation.service';

/**
 * §10.4 — six built-in templates per project (`is_active: false` until admin enables).
 */
@Injectable()
export class AutomationSeedService {
  private readonly logger = new Logger(AutomationSeedService.name);

  constructor(
    @InjectRepository(AutomationRule)
    private readonly ruleRepo: Repository<AutomationRule>,
    private readonly automation: AutomationService,
  ) {}

  async seedTemplatesForProject(projectId: string): Promise<void> {
    const templates: Array<Partial<AutomationRule>> = [
      {
        name: 'Auto-assign new bugs to team lead',
        templateKey: AutomationTemplateKey.AUTO_ASSIGN_BUG_TO_LEAD,
        triggerType: AutomationTrigger.ISSUE_CREATED,
        triggerConfig: {},
        conditionType: 'issue_type',
        conditionConfig: { value: 'bug' },
        actionType: 'assign_project_lead',
        actionConfig: {},
      },
      {
        name: 'Escalate overdue critical issues',
        templateKey: AutomationTemplateKey.ESCALATE_OVERDUE_CRITICAL,
        triggerType: AutomationTrigger.ISSUE_OVERDUE,
        triggerConfig: {},
        conditionType: 'priority_in',
        conditionConfig: { values: ['Critical'] },
        actionType: 'notify',
        actionConfig: {
          audience: 'managers',
          title: 'Critical issue overdue',
        },
      },
      {
        name: 'Close sub-tasks when story is done',
        templateKey: AutomationTemplateKey.CLOSE_SUBTASKS_ON_STORY_DONE,
        triggerType: AutomationTrigger.STATUS_CHANGED,
        triggerConfig: {},
        conditionType: 'compound',
        conditionConfig: {
          all: [
            { type: 'to_status', value: 'done' },
            { type: 'issue_type', value: 'story' },
          ],
        },
        actionType: 'close_child_issues',
        actionConfig: { status: 'done' },
      },
      {
        name: 'Notify assignees when sprint starts',
        templateKey: AutomationTemplateKey.NOTIFY_ON_SPRINT_START,
        triggerType: AutomationTrigger.SPRINT_STARTED,
        triggerConfig: {},
        conditionType: 'always',
        conditionConfig: {},
        actionType: 'notify_sprint_assignees',
        actionConfig: { title: 'Sprint started' },
      },
      {
        name: 'Unestimated issues after sprint start',
        templateKey: AutomationTemplateKey.UNESTIMATED_SPRINT_ALERT,
        triggerType: AutomationTrigger.SPRINT_STARTED,
        triggerConfig: {},
        conditionType: 'always',
        conditionConfig: {},
        actionType: 'notify',
        actionConfig: {
          audience: 'managers',
          title: 'Unestimated work in active sprint',
        },
      },
      {
        name: 'Clear blocker links when issue completed',
        templateKey: AutomationTemplateKey.REOPEN_BLOCKER_ON_DONE,
        triggerType: AutomationTrigger.STATUS_CHANGED,
        triggerConfig: {},
        conditionType: 'to_status',
        conditionConfig: { value: 'done' },
        actionType: 'remove_blocking_links',
        actionConfig: {},
      },
    ];

    for (const t of templates) {
      const exists = await this.ruleRepo.findOne({
        where: { projectId, templateKey: t.templateKey! },
      });
      if (exists) continue;
      const errs = this.automation.validateRuleDefinition({
        triggerType: t.triggerType,
        conditionType: t.conditionType,
        actionType: t.actionType,
      });
      if (errs.length) {
        this.logger.warn(
          `Skip invalid template ${t.templateKey}: ${errs.join('; ')}`,
        );
        continue;
      }
      await this.ruleRepo.save(
        this.ruleRepo.create({
          projectId,
          name: t.name!,
          templateKey: t.templateKey!,
          triggerType: t.triggerType!,
          triggerConfig: t.triggerConfig ?? {},
          conditionType: t.conditionType!,
          conditionConfig: t.conditionConfig ?? {},
          actionType: t.actionType!,
          actionConfig: t.actionConfig ?? {},
          isActive: false,
        }),
      );
    }
  }
}

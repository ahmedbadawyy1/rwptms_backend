import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ProjectFieldDefinition } from './entities/project-field-definition.entity';
import { AutomationRule } from './entities/automation-rule.entity';
import { Project } from './entities/project.entity';
import { ProjectService } from './services/project.service';

@Controller()
export class ProjectPhaseBController {
  constructor(
    @InjectRepository(ProjectFieldDefinition)
    private readonly fieldDefRepo: Repository<ProjectFieldDefinition>,
    @InjectRepository(AutomationRule)
    private readonly ruleRepo: Repository<AutomationRule>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    private readonly projectService: ProjectService,
  ) {}

  @MessagePattern(NATS_PATTERNS.PROJECT.LIST_FIELD_DEFINITIONS)
  async listFieldDefinitions(
    @Payload() payload: { orgId: string; projectId: string; userId: string; authRole?: string },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    return this.fieldDefRepo.find({
      where: { projectId: payload.projectId, organizationId: payload.orgId },
      order: { position: 'ASC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_FIELD_DEFINITION)
  async createFieldDefinition(
    @Payload()
    payload: {
      orgId: string;
      projectId: string;
      userId: string;
      authRole?: string;
      fieldKey: string;
      label: string;
      type: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const row = await this.fieldDefRepo.save(
      this.fieldDefRepo.create({
        projectId: payload.projectId,
        organizationId: payload.orgId,
        fieldKey: payload.fieldKey.trim(),
        label: payload.label.trim(),
        type: payload.type,
        options: payload.options ?? [],
        required: payload.required ?? false,
        position: payload.position ?? 0,
      }),
    );
    return row;
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.UPDATE_FIELD_DEFINITION)
  async updateFieldDefinition(
    @Payload()
    payload: {
      orgId: string;
      projectId: string;
      fieldId: string;
      userId: string;
      authRole?: string;
      label?: string;
      type?: string;
      options?: unknown[];
      required?: boolean;
      position?: number;
    },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const row = await this.fieldDefRepo.findOne({
      where: { id: payload.fieldId, projectId: payload.projectId, organizationId: payload.orgId },
    });
    if (!row) throw new RpcException({ code: 'NOT_FOUND', message: 'Field definition not found' });
    if (payload.label !== undefined) row.label = payload.label;
    if (payload.type !== undefined) row.type = payload.type;
    if (payload.options !== undefined) row.options = payload.options;
    if (payload.required !== undefined) row.required = payload.required;
    if (payload.position !== undefined) row.position = payload.position;
    return this.fieldDefRepo.save(row);
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_FIELD_DEFINITION)
  async deleteFieldDefinition(
    @Payload()
    payload: { orgId: string; projectId: string; fieldId: string; userId: string; authRole?: string },
  ) {
    await this.projectService.assertViewAccess(
      payload.userId,
      payload.projectId,
      payload.orgId,
      payload.authRole,
    );
    const result = await this.fieldDefRepo.delete({
      id: payload.fieldId,
      projectId: payload.projectId,
      organizationId: payload.orgId,
    });
    return { deleted: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.CREATE_AUTOMATION_RULE)
  async createAutomationRule(
    @Payload()
    payload: {
      orgId: string;
      projectId: string;
      userId: string;
      authRole?: string;
      name: string;
      triggerType: string;
      triggerConfig?: Record<string, unknown>;
      conditionType: string;
      conditionConfig?: Record<string, unknown>;
      actionType: string;
      actionConfig?: Record<string, unknown>;
      isActive?: boolean;
    },
  ) {
    const project = await this.projectRepo.findOne({
      where: { id: payload.projectId, organizationId: payload.orgId },
    });
    if (!project) throw new RpcException({ code: 'NOT_FOUND', message: 'Project not found' });

    const allowedTriggers = new Set([
      'issue_created',
      'issue_updated',
      'status_changed',
      'issue_status_changed',
      'assignee_changed',
      'issue_overdue',
      'sprint_started',
      'sprint_completed',
    ]);
    const allowedActions = new Set([
      'notify',
      'notify_sprint_assignees',
      'assign_project_lead',
      'change_status',
      'close_child_issues',
    ]);
    const allowedConditions = new Set([
      'always',
      'issue_type',
      'priority_in',
      'status_is',
    ]);

    if (!payload.name?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Automation rule name is required',
      });
    }
    if (!allowedTriggers.has(String(payload.triggerType))) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Unsupported triggerType. Allowed: ${[...allowedTriggers].join(', ')}`,
      });
    }
    if (!allowedActions.has(String(payload.actionType))) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Unsupported actionType. Allowed: ${[...allowedActions].join(', ')}`,
      });
    }
    if (!allowedConditions.has(String(payload.conditionType ?? 'always'))) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Unsupported conditionType. Allowed: ${[...allowedConditions].join(', ')}`,
      });
    }
    if (
      payload.actionType === 'change_status' &&
      !(payload.actionConfig as { status?: string } | undefined)?.status
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'change_status requires actionConfig.status',
      });
    }

    return this.ruleRepo.save(
      this.ruleRepo.create({
        projectId: payload.projectId,
        name: payload.name.trim(),
        triggerType: payload.triggerType,
        triggerConfig: payload.triggerConfig ?? {},
        conditionType: payload.conditionType ?? 'always',
        conditionConfig: payload.conditionConfig ?? {},
        actionType: payload.actionType,
        actionConfig: payload.actionConfig ?? {},
        isActive: payload.isActive ?? false,
        templateKey: null,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.PROJECT.DELETE_AUTOMATION_RULE)
  async deleteAutomationRule(
    @Payload()
    payload: { orgId: string; projectId: string; ruleId: string },
  ) {
    const result = await this.ruleRepo.delete({
      id: payload.ruleId,
      projectId: payload.projectId,
    });
    return { deleted: (result.affected ?? 0) > 0 };
  }
}

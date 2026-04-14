import { RpcException } from '@nestjs/microservices';
import type {
  WorkflowConfigV1,
  WorkflowConfigV2,
  WorkflowStatusCategory,
} from '@rwptms/shared';

/** Mirrors legacy TaskStateMachineService graph (§4.2 default). */
export const DEFAULT_WORKFLOW_CONFIG_V1: WorkflowConfigV1 = {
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

export function assertValidWorkflowConfig(raw: unknown): WorkflowConfigV1 {
  if (raw == null || typeof raw !== 'object') {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowConfig must be an object',
    });
  }
  const o = raw as Record<string, unknown>;
  if (o.version !== 1) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowConfig.version must be 1',
    });
  }
  if (!o.transitions || typeof o.transitions !== 'object') {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowConfig.transitions is required',
    });
  }
  for (const [k, v] of Object.entries(o.transitions as Record<string, unknown>)) {
    if (typeof k !== 'string' || !Array.isArray(v)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Each workflow transition value must be a string array',
      });
    }
    for (const t of v) {
      if (typeof t !== 'string') {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Transition targets must be strings',
        });
      }
    }
  }
  return raw as WorkflowConfigV1;
}

export function assertValidWorkflowConfigV2(raw: unknown): WorkflowConfigV2 {
  if (raw == null || typeof raw !== 'object') {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowV2 must be an object',
    });
  }
  const o = raw as Record<string, unknown>;
  if (o.version !== 2) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowV2.version must be 2',
    });
  }
  if (!Array.isArray(o.statuses) || !Array.isArray(o.transitions)) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'workflowV2.statuses and workflowV2.transitions are required arrays',
    });
  }
  const allowed: WorkflowStatusCategory[] = ['TODO', 'IN_PROGRESS', 'DONE'];
  const ids = new Set<string>();
  let hasDone = false;
  for (const s of o.statuses as Array<Record<string, unknown>>) {
    const id = String(s.id ?? '');
    const category = String(s.category ?? '') as WorkflowStatusCategory;
    if (!id || !allowed.includes(category)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Each workflow status must have id and valid category',
      });
    }
    if (ids.has(id)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Duplicate workflow status id: ${id}`,
      });
    }
    ids.add(id);
    if (category === 'DONE') hasDone = true;
  }
  if (!hasDone) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'Workflow must include at least one DONE status category',
    });
  }
  for (const t of o.transitions as Array<Record<string, unknown>>) {
    const from = String(t.fromStatusId ?? '');
    const to = String(t.toStatusId ?? '');
    if (!ids.has(from) || !ids.has(to)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Transitions must reference existing status ids',
      });
    }
  }
  return raw as WorkflowConfigV2;
}

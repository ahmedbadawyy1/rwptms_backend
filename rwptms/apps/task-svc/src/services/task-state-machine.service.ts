import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import type { WorkflowConfigV1 } from '@rwptms/shared';
import type { Issue } from '../entities/issue.entity';
import type { IssueWorkflowStatus } from '../constants/issue.enums';
import { UserRole, ROLE_HIERARCHY } from '@rwptms/shared';

const VALID_TRANSITIONS: Record<IssueWorkflowStatus, IssueWorkflowStatus[]> = {
  backlog: ['todo', 'in_progress', 'cancelled'],
  todo: ['in_progress', 'cancelled'],
  in_progress: ['review', 'done', 'cancelled'],
  review: ['in_progress', 'done', 'cancelled'],
  done: ['in_progress'],
  cancelled: [],
};

/** (from, to) pairs that require role >= manager */
const MANAGER_ONLY_TRANSITIONS: Array<[IssueWorkflowStatus, IssueWorkflowStatus]> = [
  ['in_progress', 'done'],
  ['done', 'in_progress'],
  ['review', 'done'],
  ['todo', 'cancelled'],
  ['in_progress', 'cancelled'],
  ['review', 'cancelled'],
];

function isManagerOnly(from: IssueWorkflowStatus, to: IssueWorkflowStatus): boolean {
  return MANAGER_ONLY_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

function isAnyToCancelled(to: IssueWorkflowStatus): boolean {
  return to === 'cancelled';
}

@Injectable()
export class TaskStateMachineService {
  /**
   * JP-021 — `workflow` defines allowed edges; falls back to built-in graph when missing.
   */
  validateTransition(
    from: IssueWorkflowStatus,
    to: IssueWorkflowStatus,
    role: UserRole | string | undefined,
    userId: string,
    task: Issue,
    workflow?: WorkflowConfigV1 | null,
  ): void {
    // Jira-like reopen: allow moving from DONE back to active states freely.
    if (from === 'done' && to !== 'done' && to !== 'cancelled') {
      return;
    }

    if (from === 'cancelled') {
      throw new RpcException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Cannot transition from cancelled state',
      });
    }

    const fromKey = String(from).toLowerCase();
    const toKey = String(to).toLowerCase();
    let allowedList: IssueWorkflowStatus[];
    if (workflow?.transitions?.[fromKey]?.length) {
      allowedList = workflow.transitions[fromKey] as IssueWorkflowStatus[];
    } else {
      allowedList = VALID_TRANSITIONS[from];
    }
    if (!allowedList?.map((x) => String(x).toLowerCase()).includes(toKey)) {
      throw new RpcException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Transition from ${from} to ${to} is not allowed`,
      });
    }

    if (isManagerOnly(from, to) || isAnyToCancelled(to)) {
      const userLevel = role ? (ROLE_HIERARCHY[role as UserRole] ?? 0) : 0;
      const managerLevel = ROLE_HIERARCHY[UserRole.MANAGER];
      if (userLevel < managerLevel) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Manager role required for this transition',
        });
      }
    }

    if (from === 'in_progress' && to === 'review') {
      if (task.assigneeId !== userId) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Only the assignee can move task to review',
        });
      }
    }
  }
}

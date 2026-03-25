import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import type { Task } from '../entities/task.entity';
import type { TaskStatus } from '../entities/task.entity';
import { UserRole, ROLE_HIERARCHY } from '@rwptms/shared';

const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  todo: ['in_progress', 'cancelled'],
  in_progress: ['review', 'done', 'cancelled'],
  review: ['in_progress', 'done', 'cancelled'],
  done: ['in_progress'],
  cancelled: [],
};

/** (from, to) pairs that require role >= manager */
const MANAGER_ONLY_TRANSITIONS: Array<[TaskStatus, TaskStatus]> = [
  ['in_progress', 'done'],
  ['done', 'in_progress'],
  ['review', 'done'],
  ['todo', 'cancelled'],
  ['in_progress', 'cancelled'],
  ['review', 'cancelled'],
];

function isManagerOnly(from: TaskStatus, to: TaskStatus): boolean {
  return MANAGER_ONLY_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

function isAnyToCancelled(to: TaskStatus): boolean {
  return to === 'cancelled';
}

@Injectable()
export class TaskStateMachineService {
  validateTransition(
    from: TaskStatus,
    to: TaskStatus,
    role: UserRole | string | undefined,
    userId: string,
    task: Task,
  ): void {
    if (from === 'cancelled') {
      throw new RpcException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Cannot transition from cancelled state',
      });
    }

    const allowed = VALID_TRANSITIONS[from];
    if (!allowed?.includes(to)) {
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

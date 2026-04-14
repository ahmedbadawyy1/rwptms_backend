/**
 * JP-020/021 — persisted per project; null/empty uses service defaults.
 */
export type WorkflowConfigV1 = {
  version: 1;
  /** Lowercase status key → allowed target statuses */
  transitions: Record<string, string[]>;
};

export type WorkflowStatusCategory = 'TODO' | 'IN_PROGRESS' | 'DONE';

export type WorkflowStatusV2 = {
  id: string;
  key: string;
  name: string;
  category: WorkflowStatusCategory;
  position: number;
  isInitial?: boolean;
};

export type WorkflowTransitionV2 = {
  id: string;
  fromStatusId: string;
  toStatusId: string;
  allowedRoles: string[];
};

export type WorkflowConfigV2 = {
  version: 2;
  statuses: WorkflowStatusV2[];
  transitions: WorkflowTransitionV2[];
};

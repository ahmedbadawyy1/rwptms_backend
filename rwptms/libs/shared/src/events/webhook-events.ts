/** Versioned webhook event catalog (dot notation). */
export const WebhookEvent = {
  TASK_CREATED: 'task.created',
  TASK_UPDATED: 'task.updated',
  SESSION_CHECKED_OUT: 'session.checked_out',
  LEAVE_APPROVED: 'leave.approved',
  MEETING_ENDED: 'meeting.ended',
} as const;

export type WebhookEventKey = (typeof WebhookEvent)[keyof typeof WebhookEvent];

/** Legacy snake_case names still emitted during 90-day transition. */
export const WebhookEventLegacyMap: Record<string, WebhookEventKey> = {
  task_created: WebhookEvent.TASK_CREATED,
  task_updated: WebhookEvent.TASK_UPDATED,
  employee_checked_out: WebhookEvent.SESSION_CHECKED_OUT,
  leave_approved: WebhookEvent.LEAVE_APPROVED,
  meeting_ended: WebhookEvent.MEETING_ENDED,
};

export function normalizeWebhookEvent(event: string): string {
  return WebhookEventLegacyMap[event] ?? event;
}

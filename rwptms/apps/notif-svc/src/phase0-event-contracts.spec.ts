/**
 * Phase 0 event contract guards — keep in sync with
 * docs/product/TASKIO_EVENT_CATALOG.md
 */

describe('Phase 0 NATS event contracts', () => {
  function requireFields(
    payload: Record<string, unknown>,
    fields: string[],
  ): string[] {
    return fields.filter((f) => {
      const v = payload[f];
      return v === undefined || v === null || v === '';
    });
  }

  it('task.comment_added requires orgId, taskId, userId', () => {
    const good = {
      taskId: 't1',
      commentId: 'c1',
      userId: 'u1',
      assigneeId: 'a1',
      orgId: 'o1',
      projectId: 'p1',
    };
    expect(requireFields(good, ['taskId', 'commentId', 'userId', 'orgId', 'projectId'])).toEqual(
      [],
    );
    expect(requireFields({ taskId: 't1', commentId: 'c1', userId: 'u1' }, ['orgId'])).toEqual([
      'orgId',
    ]);
  });

  it('task.overdue accepts assigneeId/userId and orgId/organizationId', () => {
    const fromCron = {
      taskId: 't1',
      userId: 'a1',
      assigneeId: 'a1',
      organizationId: 'o1',
      orgId: 'o1',
    };
    const assigneeId = fromCron.assigneeId ?? fromCron.userId;
    const orgId = fromCron.orgId ?? fromCron.organizationId;
    expect(assigneeId).toBe('a1');
    expect(orgId).toBe('o1');
  });

  it('issue.status_changed requires projectId for WS rooms', () => {
    const event = {
      issueId: 'i1',
      projectId: 'p1',
      orgId: 'o1',
      fromStatus: 'todo',
      toStatus: 'in_progress',
      userId: 'u1',
    };
    expect(requireFields(event, ['issueId', 'projectId', 'orgId', 'fromStatus', 'toStatus'])).toEqual(
      [],
    );
  });

  it('time.close_open_sessions requires taskId or userId', () => {
    const okTask = { taskId: 't1', orgId: 'o1' };
    const okUser = { userId: 'u1', orgId: 'o1' };
    const bad = { orgId: 'o1' };
    expect(Boolean(okTask.taskId || (okTask as { userId?: string }).userId)).toBe(true);
    expect(Boolean(okUser.userId || (okUser as { taskId?: string }).taskId)).toBe(true);
    expect(Boolean((bad as { taskId?: string }).taskId || (bad as { userId?: string }).userId)).toBe(
      false,
    );
  });

  it('automation.notify requires orgId and targetUserIds for delivery', () => {
    const payload = {
      orgId: 'o1',
      projectId: 'p1',
      issueId: 'i1',
      title: 'Rule fired',
      targetUserIds: ['u1'],
    };
    expect(payload.orgId).toBeTruthy();
    expect(payload.targetUserIds.length).toBeGreaterThan(0);
  });
});

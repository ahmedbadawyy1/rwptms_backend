import {
  buildGanttTree,
  durationDaysForIssue,
  issueToGanttBar,
  normalizeBlockEdges,
} from './gantt.utils';
import type { Issue } from '../entities/issue.entity';

function issue(partial: Partial<Issue> & Pick<Issue, 'id' | 'key' | 'title'>): Issue {
  return {
    projectId: 'p1',
    organizationId: 'o1',
    description: null,
    issueType: 'task',
    status: 'todo',
    priority: 'Medium',
    assigneeId: null,
    reporterId: 'u1',
    epicId: null,
    versionId: null,
    parentId: null,
    sprintId: null,
    storyPoints: null,
    originalEst: 0,
    remainingEst: 0,
    timeLogged: 0,
    rank: 'U',
    dueDate: null,
    startDate: null,
    baselineStartDate: null,
    baselineDueDate: null,
    recurrenceRule: null,
    recurrenceParentId: null,
    labels: [],
    customFields: {},
    startedAt: null,
    completedAt: null,
    resolution: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: 'u1',
    deletedAt: null,
    comments: [],
    attachments: [],
    ...partial,
  } as Issue;
}

describe('gantt.utils', () => {
  it('builds epic → task → subtask tree with rolled-up progress', () => {
    const epic = issue({
      id: 'e1',
      key: 'P-1',
      title: 'Auth',
      issueType: 'epic',
      startDate: '2026-07-01',
      dueDate: '2026-08-31',
    });
    const task = issue({
      id: 't1',
      key: 'P-2',
      title: 'Login API',
      epicId: 'e1',
      startDate: '2026-07-01',
      dueDate: '2026-07-10',
      status: 'done',
      storyPoints: 2,
    });
    const sub = issue({
      id: 's1',
      key: 'P-3',
      title: 'Unit tests',
      epicId: 'e1',
      parentId: 't1',
      startDate: '2026-07-08',
      dueDate: '2026-07-10',
      status: 'todo',
      storyPoints: 1,
    });

    const tree = buildGanttTree([epic, task, sub]);
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe('e1');
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children![0].id).toBe('t1');
    expect(tree[0].children![0].children).toHaveLength(1);
    expect(tree[0].children![0].children![0].id).toBe('s1');
    expect(tree[0].progressPct).toBeGreaterThanOrEqual(0);
    expect(tree[0].dateSource).toBe('explicit');
  });

  it('rolls up epic dates from children when epic undated', () => {
    const epic = issue({
      id: 'e1',
      key: 'P-1',
      title: 'Auth',
      issueType: 'epic',
    });
    const task = issue({
      id: 't1',
      key: 'P-2',
      title: 'Login',
      epicId: 'e1',
      startDate: '2026-07-01',
      dueDate: '2026-07-15',
      status: 'done',
      storyPoints: 5,
    });
    const tree = buildGanttTree([epic, task]);
    expect(tree[0].startDate).toBe('2026-07-01');
    expect(tree[0].dueDate).toBe('2026-07-15');
    expect(tree[0].dateSource).toBe('rolled_up');
    expect(tree[0].progressPct).toBe(100);
  });

  it('attaches assignee display from map', () => {
    const bar = issueToGanttBar(
      issue({
        id: 'x',
        key: 'P-9',
        title: 'X',
        assigneeId: 'u-1',
        startDate: '2026-07-01',
        dueDate: '2026-07-03',
      }),
      undefined,
      { 'u-1': { displayName: 'Ahmed Badawy', email: 'a@x.com' } },
    );
    expect(bar.assignee?.displayName).toBe('Ahmed Badawy');
    expect(bar.statusCategory).toBe('todo');
  });

  it('normalizes blocks and is_blocked_by', () => {
    const deps = normalizeBlockEdges(
      [
        { sourceId: 'a', targetId: 'b', linkType: 'blocks' },
        { sourceId: 'c', targetId: 'd', linkType: 'is_blocked_by' },
      ],
      new Set(['a', 'b', 'c', 'd']),
    );
    expect(deps).toEqual([
      { fromId: 'a', toId: 'b', linkType: 'blocks' },
      { fromId: 'd', toId: 'c', linkType: 'blocks' },
    ]);
  });

  it('computes duration and baseline fields on bars', () => {
    const bar = issueToGanttBar(
      issue({
        id: 'x',
        key: 'P-9',
        title: 'X',
        startDate: '2026-07-01',
        dueDate: '2026-07-03',
        baselineStartDate: '2026-06-28',
        baselineDueDate: '2026-07-02',
        startedAt: new Date('2026-07-01T10:00:00Z'),
      }),
    );
    expect(durationDaysForIssue(issue({
      id: 'x',
      key: 'P-9',
      title: 'X',
      startDate: '2026-07-01',
      dueDate: '2026-07-03',
    }))).toBe(3);
    expect(bar.baselineStartDate).toBe('2026-06-28');
    expect(bar.actualStartDate).toBe('2026-07-01');
  });
});

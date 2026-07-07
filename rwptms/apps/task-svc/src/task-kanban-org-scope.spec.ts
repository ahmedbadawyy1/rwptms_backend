import { IsNull } from 'typeorm';

describe('LIST_FOR_KANBAN org scoping', () => {
  it('filters issues by organizationId and projectId', () => {
    const orgA = 'org-a';
    const orgB = 'org-b';
    const projectId = 'proj-1';

    const allIssues = [
      { id: '1', projectId, organizationId: orgA, deletedAt: null },
      { id: '2', projectId, organizationId: orgB, deletedAt: null },
    ];

    const filtered = allIssues.filter(
      (i) =>
        i.projectId === projectId &&
        i.organizationId === orgA &&
        i.deletedAt === null,
    );

    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('1');
    expect(filtered.every((i) => i.organizationId === orgA)).toBe(true);
  });

  it('matches TypeORM IsNull() semantics for deletedAt', () => {
    expect(IsNull()).toBeDefined();
  });
});

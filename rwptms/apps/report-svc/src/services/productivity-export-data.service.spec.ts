import { resolveExportScopeFilters } from './productivity-export-data.service';

describe('resolveExportScopeFilters', () => {
  it('forces personal scope for employees when no userId is sent', () => {
    expect(
      resolveExportScopeFilters({
        callerUserId: 'emp-1',
        authRole: 'employee',
      }),
    ).toEqual({ targetUserId: 'emp-1', teamId: undefined });
  });

  it('ignores teamId for employees', () => {
    expect(
      resolveExportScopeFilters({
        callerUserId: 'emp-1',
        authRole: 'employee',
        teamId: 'team-1',
      }),
    ).toEqual({ targetUserId: 'emp-1', teamId: undefined });
  });

  it('allows org-wide export for managers when filters are omitted', () => {
    expect(
      resolveExportScopeFilters({
        callerUserId: 'mgr-1',
        authRole: 'manager',
      }),
    ).toEqual({ targetUserId: undefined, teamId: undefined });
  });

  it('keeps explicit employee filter for managers', () => {
    expect(
      resolveExportScopeFilters({
        callerUserId: 'mgr-1',
        authRole: 'manager',
        targetUserId: 'emp-2',
      }),
    ).toEqual({ targetUserId: 'emp-2', teamId: undefined });
  });
});

import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OAuthScopeGuard } from './oauth-scope.guard';
import { ALLOWS_API_KEY_SCOPES_KEY } from '@rwptms/shared';

describe('OAuthScopeGuard', () => {
  const reflector = {
    getAllAndOverride: jest.fn(),
  };
  const guard = new OAuthScopeGuard(reflector as unknown as Reflector);

  const context = (user: Record<string, unknown> | undefined) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as ExecutionContext;

  it('allows interactive JWT users without scope checks', () => {
    reflector.getAllAndOverride.mockReturnValue(['tasks:read']);
    expect(
      guard.canActivate(
        context({ userId: 'u1', orgId: 'o1', role: 'employee', authType: 'jwt' }),
      ),
    ).toBe(true);
  });

  it('rejects OAuth tokens missing required scope', () => {
    reflector.getAllAndOverride.mockReturnValue(['tasks:write']);
    expect(() =>
      guard.canActivate(
        context({
          userId: 'u1',
          orgId: 'o1',
          role: 'employee',
          authType: 'oauth',
          scopes: ['tasks:read'],
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows OAuth tokens with required scopes', () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === ALLOWS_API_KEY_SCOPES_KEY ? ['tasks:read'] : undefined,
    );
    expect(
      guard.canActivate(
        context({
          userId: 'u1',
          orgId: 'o1',
          role: 'employee',
          authType: 'oauth',
          scopes: ['tasks:read', 'tasks:write'],
        }),
      ),
    ).toBe(true);
  });
});

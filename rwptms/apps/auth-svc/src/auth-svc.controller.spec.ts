import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { AuthUser, AuthUserStatus } from './entities/auth-user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { InvitationToken } from './entities/invitation-token.entity';
import { PasswordService } from './services/password.service';
import { RedisService } from './services/redis.service';
import { MailService } from './services/mail.service';

jest.mock('uuid', () => ({ v4: jest.fn(() => 'mock-uuid') }));

jest.mock('@rwptms/shared', () => ({
  ...jest.requireActual('@rwptms/shared'),
}));

jest.mock('./services/mfa.service', () => ({
  MfaService: jest.fn().mockImplementation(() => ({
    verifyTotpCode: jest.fn(),
    setMfaEnabled: jest.fn(),
    generateMfaSecret: jest.fn(),
  })),
}));

jest.mock('./services/token.service', () => ({
  TokenService: jest.fn().mockImplementation(() => ({
    generateTokenPair: jest.fn(),
    generateMfaToken: jest.fn(),
    generateLoginSessionToken: jest.fn(),
    verifyLoginSessionToken: jest.fn(),
    verifyAccessToken: jest.fn(),
    rotateRefreshToken: jest.fn(),
    revokeAllUserTokens: jest.fn(),
    revokeRefreshTokenAndBlacklistAccess: jest.fn(),
    verifyMfaToken: jest.fn(),
  })),
  SessionManagementError: class SessionManagementError extends Error {},
}));

import { AuthSvcController } from './auth-svc.controller';
import { MfaService } from './services/mfa.service';
import { TokenService } from './services/token.service';
import { NATS_PATTERNS } from '@rwptms/shared';

const activeUser = {
  id: 'auth-1',
  email: 'john@example.com',
  passwordHash: 'hash',
  status: AuthUserStatus.ACTIVE,
  mfaEnabled: false,
  lockedUntil: null,
  failedLoginAttempts: 0,
};

const membershipA = {
  orgId: 'org-a',
  orgName: 'Acme',
  slug: 'acme',
  role: 'org_admin',
  userId: 'user-a',
  workspaceUrl: 'https://acme.taskio.digital',
};

const membershipB = {
  orgId: 'org-b',
  orgName: 'Beta Corp',
  slug: 'beta-corp',
  role: 'employee',
  userId: 'user-b',
  workspaceUrl: 'https://beta-corp.taskio.digital',
};

describe('AuthSvcController', () => {
  let controller: AuthSvcController;
  let authUserRepo: { findOne: jest.Mock; save: jest.Mock; update: jest.Mock };
  let passwordResetRepo: {
    findOne: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let invitationRepo: { findOne: jest.Mock; delete: jest.Mock };
  let passwordService: { hashPassword: jest.Mock; verifyPassword: jest.Mock };
  let tokenService: {
    generateTokenPair: jest.Mock;
    generateMfaToken: jest.Mock;
    generateLoginSessionToken: jest.Mock;
    verifyLoginSessionToken: jest.Mock;
    verifyAccessToken: jest.Mock;
    rotateRefreshToken: jest.Mock;
    revokeAllUserTokens: jest.Mock;
    revokeRefreshTokenAndBlacklistAccess: jest.Mock;
    verifyMfaToken: jest.Mock;
  };
  let redis: {
    get: jest.Mock;
    set: jest.Mock;
    incr: jest.Mock;
    expire: jest.Mock;
    del: jest.Mock;
    smembers: jest.Mock;
  };
  let eventClient: { emit: jest.Mock };
  let userClient: { send: jest.Mock };
  let billingClient: { send: jest.Mock };

  beforeEach(async () => {
    authUserRepo = {
      findOne: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
    };
    passwordResetRepo = {
      findOne: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
    };
    invitationRepo = { findOne: jest.fn(), delete: jest.fn() };
    passwordService = {
      hashPassword: jest.fn().mockResolvedValue('hashed'),
      verifyPassword: jest.fn(),
    };
    tokenService = {
      generateTokenPair: jest.fn().mockResolvedValue({
        accessToken: 'at',
        refreshToken: 'rt',
        expiresIn: 900,
      }),
      generateMfaToken: jest.fn().mockReturnValue('mfa-token'),
      generateLoginSessionToken: jest.fn().mockReturnValue('login-session'),
      verifyLoginSessionToken: jest.fn().mockReturnValue({ authUserId: 'auth-1' }),
      verifyAccessToken: jest.fn(),
      rotateRefreshToken: jest.fn(),
      revokeAllUserTokens: jest.fn().mockResolvedValue(undefined),
      revokeRefreshTokenAndBlacklistAccess: jest.fn().mockResolvedValue(true),
      verifyMfaToken: jest.fn(),
    };
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      incr: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
      smembers: jest.fn().mockResolvedValue([]),
    };
    eventClient = { emit: jest.fn() };
    userClient = { send: jest.fn() };
    billingClient = {
      send: jest.fn().mockReturnValue(
        of({ status: 'active', features: [], planSlug: 'free' }),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthSvcController],
      providers: [
        { provide: getRepositoryToken(AuthUser), useValue: authUserRepo },
        {
          provide: getRepositoryToken(PasswordResetToken),
          useValue: passwordResetRepo,
        },
        {
          provide: getRepositoryToken(InvitationToken),
          useValue: invitationRepo,
        },
        { provide: PasswordService, useValue: passwordService },
        { provide: TokenService, useValue: tokenService },
        { provide: MfaService, useValue: { verifyTotpCode: jest.fn(), setMfaEnabled: jest.fn(), generateMfaSecret: jest.fn() } },
        { provide: RedisService, useValue: redis },
        { provide: MailService, useValue: { sendPasswordReset: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: 'EVENT_CLIENT', useValue: eventClient },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: 'BILLING_SERVICE', useValue: billingClient },
      ],
    }).compile();

    controller = module.get<AuthSvcController>(AuthSvcController);
  });

  function mockMemberships(memberships: typeof membershipA[]) {
    userClient.send.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.USER.LIST_MEMBERSHIPS_FOR_AUTH_USER) {
        return of({ memberships });
      }
      if (pattern === NATS_PATTERNS.USER.RESOLVE_AUTH_USER_ID) {
        return of({ authUserId: 'auth-1' });
      }
      return of({});
    });
  }

  function setupSuccessfulLogin() {
    authUserRepo.findOne.mockResolvedValue(activeUser);
    passwordService.verifyPassword.mockResolvedValue(true);
    authUserRepo.update.mockResolvedValue(undefined);
  }

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('login — multi-org', () => {
    it('issues tokens immediately for a single membership', async () => {
      setupSuccessfulLogin();
      mockMemberships([membershipA]);

      const result = await controller.login({
        email: 'john@example.com',
        password: 'secret',
      });

      expect(result).toMatchObject({
        accessToken: 'at',
        refreshToken: 'rt',
        orgId: 'org-a',
        slug: 'acme',
        workspaceUrl: 'https://acme.taskio.digital',
      });
      expect(tokenService.generateTokenPair).toHaveBeenCalledWith(
        'user-a',
        'org-a',
        'org_admin',
        undefined,
        undefined,
        'free',
        'active',
        [],
        'auth-1',
      );
    });

    it('returns org_selection_required when user has multiple memberships', async () => {
      setupSuccessfulLogin();
      mockMemberships([membershipA, membershipB]);

      const result = await controller.login({
        email: 'john@example.com',
        password: 'secret',
      });

      expect(result).toEqual({
        status: 'org_selection_required',
        login_session: 'login-session',
        memberships: [membershipA, membershipB],
      });
      expect(tokenService.generateLoginSessionToken).toHaveBeenCalledWith('auth-1');
      expect(tokenService.generateTokenPair).not.toHaveBeenCalled();
    });

    it('auto-selects org by workspaceSlug (subdomain login)', async () => {
      setupSuccessfulLogin();
      mockMemberships([membershipA, membershipB]);

      const result = await controller.login({
        email: 'john@example.com',
        password: 'secret',
        workspaceSlug: 'acme',
      });

      expect(result).toMatchObject({
        orgId: 'org-a',
        slug: 'acme',
      });
    });

    it('selects org when orgId is provided on retry', async () => {
      setupSuccessfulLogin();
      mockMemberships([membershipA, membershipB]);

      const result = await controller.login({
        email: 'john@example.com',
        password: 'secret',
        orgId: 'org-b',
      });

      expect(result).toMatchObject({
        orgId: 'org-b',
        slug: 'beta-corp',
        role: 'employee',
      });
    });
  });

  describe('loginSelectOrg', () => {
    it('issues tokens for the chosen org', async () => {
      authUserRepo.findOne.mockResolvedValue(activeUser);
      mockMemberships([membershipA, membershipB]);

      const result = await controller.loginSelectOrg({
        loginSession: 'login-session',
        orgId: 'org-b',
      });

      expect(tokenService.verifyLoginSessionToken).toHaveBeenCalledWith('login-session');
      expect(result).toMatchObject({
        orgId: 'org-b',
        accessToken: 'at',
      });
    });
  });

  describe('switchOrg', () => {
    it('issues new tokens for target org and revokes refresh when provided', async () => {
      authUserRepo.findOne.mockResolvedValue(activeUser);
      mockMemberships([membershipA, membershipB]);

      const result = await controller.switchOrg({
        membershipUserId: 'user-a',
        orgId: 'org-b',
        refreshToken: 'old-rt',
      });

      expect(tokenService.revokeRefreshTokenAndBlacklistAccess).toHaveBeenCalledWith(
        'old-rt',
        'mock-uuid',
      );
      expect(result).toMatchObject({
        orgId: 'org-b',
        slug: 'beta-corp',
      });
    });
  });

  describe('listMemberships', () => {
    it('returns memberships for resolved auth user', async () => {
      mockMemberships([membershipA, membershipB]);

      const result = await controller.listMemberships({ membershipUserId: 'user-a' });

      expect(userClient.send).toHaveBeenCalledWith(
        NATS_PATTERNS.USER.LIST_MEMBERSHIPS_FOR_AUTH_USER,
        { authUserId: 'auth-1', loginEligible: true },
      );
      expect(result).toEqual({ memberships: [membershipA, membershipB] });
    });
  });

  describe('register', () => {
    it('should create user and emit user.registered', async () => {
      authUserRepo.findOne.mockResolvedValue(null);
      authUserRepo.save.mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        status: AuthUserStatus.ACTIVE,
      });
      userClient.send.mockReturnValue(
        of({ orgId: 'org-1', slug: 'test', organization: {}, user: {} }),
      );

      const result = await controller.register({
        email: 'Test@Example.com',
        password: 'secret123',
        orgName: 'Test Org',
      });

      expect(authUserRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'test@example.com' },
      });
      expect(result).toMatchObject({
        userId: 'user-1',
        email: 'test@example.com',
        status: AuthUserStatus.ACTIVE,
        orgId: 'org-1',
        slug: 'test',
        accessToken: 'at',
        refreshToken: 'rt',
      });
    });

    it('should throw VALIDATION_ERROR when email exists', async () => {
      authUserRepo.findOne.mockResolvedValue({
        id: 'existing',
        email: 'test@example.com',
      });

      await expect(
        controller.register({ email: 'test@example.com', password: 'secret' }),
      ).rejects.toThrow(RpcException);
    });
  });

  describe('login — errors', () => {
    it('should throw UNAUTHORIZED when user not found', async () => {
      authUserRepo.findOne.mockResolvedValue(null);

      await expect(
        controller.login({ email: 'nobody@example.com', password: 'secret' }),
      ).rejects.toThrow(RpcException);
    });

    it('should return mfa_required when user has MFA enabled', async () => {
      authUserRepo.findOne.mockResolvedValue({
        ...activeUser,
        mfaEnabled: true,
      });
      passwordService.verifyPassword.mockResolvedValue(true);

      const result = await controller.login({
        email: 'mfa@example.com',
        password: 'secret',
      });

      expect(result).toEqual({
        status: 'mfa_required',
        mfa_token: 'mfa-token',
      });
    });
  });

  describe('validateToken', () => {
    it('should return userId, orgId, role when token valid and not blacklisted', async () => {
      tokenService.verifyAccessToken.mockReturnValue({
        sub: 'user-1',
        org: 'org-1',
        role: 'employee',
        jti: 'jti-1',
      });
      redis.get.mockResolvedValue(null);

      const result = await controller.validateToken({
        accessToken: 'valid-token',
      });

      expect(result).toEqual({
        userId: 'user-1',
        orgId: 'org-1',
        role: 'employee',
      });
    });
  });

  describe('inviteAccept', () => {
    it('should return valid: false when token not found', async () => {
      invitationRepo.findOne.mockResolvedValue(null);

      const result = await controller.inviteAccept({
        token: 'bad-token',
        password: 'password123',
      });

      expect(result).toEqual({ valid: false });
    });

    it('links existing auth user to a second org membership', async () => {
      invitationRepo.findOne.mockResolvedValue({
        id: 'inv-1',
        orgId: 'org-b',
        email: 'john@example.com',
        role: 'employee',
        expiresAt: new Date(Date.now() + 3600000),
      });
      userClient.send.mockImplementation((pattern: string) => {
        if (pattern === NATS_PATTERNS.USER.GET_INVITED_USER_FOR_ACCEPT) {
          return of({ user: { id: 'user-b' } });
        }
        if (pattern === NATS_PATTERNS.USER.ACTIVATE_INVITED_USER) {
          return of({ user: { id: 'user-b' } });
        }
        return of({});
      });
      authUserRepo.findOne.mockResolvedValue({
        id: 'auth-1',
        email: 'john@example.com',
      });
      invitationRepo.delete = jest.fn().mockResolvedValue(undefined);

      const result = await controller.inviteAccept({
        token: 'invite-token',
        password: 'password123',
        firstName: 'John',
        lastName: 'Doe',
      });

      expect(result).toMatchObject({
        valid: true,
        orgId: 'org-b',
        linkedExistingAccount: true,
      });
    });
  });
});

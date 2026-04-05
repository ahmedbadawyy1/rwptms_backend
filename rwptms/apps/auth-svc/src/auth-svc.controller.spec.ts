import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { AuthUser, AuthUserStatus } from './entities/auth-user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { InvitationToken } from './entities/invitation-token.entity';
import { PasswordService } from './services/password.service';
import { RedisService } from './services/redis.service';

jest.mock('uuid', () => ({ v4: jest.fn(() => 'mock-uuid') }));

jest.mock('@rwptms/shared', () => ({
  NATS_PATTERNS: {
    AUTH: {
      REGISTER: 'auth.register',
      LOGIN: 'auth.login',
      REFRESH: 'auth.refresh',
      VALIDATE_TOKEN: 'auth.validate_token',
      LOGOUT: 'auth.logout',
      LOGOUT_ALL: 'auth.logout_all',
      MFA_SETUP: 'auth.mfa.setup',
      MFA_VERIFY: 'auth.mfa.verify',
      MFA_CHALLENGE: 'auth.mfa.challenge',
      FORGOT_PASSWORD: 'auth.forgot_password',
      PASSWORD_RESET: 'auth.password.reset',
      REVOKE_USER: 'auth.revoke_user',
      INVITE_ACCEPT: 'auth.invite.accept',
    },
  },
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
    verifyAccessToken: jest.fn(),
    rotateRefreshToken: jest.fn(),
    revokeAllUserTokens: jest.fn(),
    revokeRefreshTokenAndBlacklistAccess: jest.fn(),
    verifyMfaToken: jest.fn(),
  })),
}));

import { AuthSvcController } from './auth-svc.controller';
import { MfaService } from './services/mfa.service';
import { TokenService } from './services/token.service';

describe('AuthSvcController', () => {
  let controller: AuthSvcController;
  let authUserRepo: { findOne: jest.Mock; save: jest.Mock; update: jest.Mock };
  let passwordResetRepo: {
    findOne: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let invitationRepo: { findOne: jest.Mock };
  let passwordService: { hashPassword: jest.Mock; verifyPassword: jest.Mock };
  let tokenService: {
    generateTokenPair: jest.Mock;
    generateMfaToken: jest.Mock;
    verifyAccessToken: jest.Mock;
    rotateRefreshToken: jest.Mock;
    revokeAllUserTokens: jest.Mock;
    revokeRefreshTokenAndBlacklistAccess: jest.Mock;
    verifyMfaToken: jest.Mock;
  };
  let mfaService: {
    verifyTotpCode: jest.Mock;
    setMfaEnabled: jest.Mock;
    generateMfaSecret: jest.Mock;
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
    invitationRepo = { findOne: jest.fn() };
    passwordService = {
      hashPassword: jest.fn().mockResolvedValue('hashed'),
      verifyPassword: jest.fn(),
    };
    tokenService = {
      generateTokenPair: jest.fn().mockResolvedValue({
        accessToken: 'at',
        refreshToken: 'rt',
        expiresIn: 2 * 24 * 60 * 60,
      }),
      generateMfaToken: jest.fn().mockReturnValue('mfa-token'),
      verifyAccessToken: jest.fn(),
      rotateRefreshToken: jest.fn(),
      revokeAllUserTokens: jest.fn().mockResolvedValue(undefined),
      revokeRefreshTokenAndBlacklistAccess: jest.fn().mockResolvedValue(true),
      verifyMfaToken: jest.fn(),
    };
    mfaService = {
      verifyTotpCode: jest.fn(),
      setMfaEnabled: jest.fn().mockResolvedValue(undefined),
      generateMfaSecret: jest.fn().mockResolvedValue({
        otpauthUri: 'uri',
        qrCodeBase64: 'qr',
        backupCodes: [],
      }),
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
        { provide: MfaService, useValue: mfaService },
        { provide: RedisService, useValue: redis },
        { provide: 'EVENT_CLIENT', useValue: eventClient },
      ],
    }).compile();

    controller = module.get<AuthSvcController>(AuthSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('register', () => {
    it('should create user and emit user.registered', async () => {
      authUserRepo.findOne.mockResolvedValue(null);
      authUserRepo.save.mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        status: AuthUserStatus.INVITED,
      });

      const result = await controller.register({
        email: 'Test@Example.com',
        password: 'secret123',
      });

      expect(authUserRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'test@example.com' },
      });
      expect(passwordService.hashPassword).toHaveBeenCalledWith('secret123');
      expect(authUserRepo.save).toHaveBeenCalled();
      expect(eventClient.emit).toHaveBeenCalledWith(
        'user.registered',
        expect.any(Object),
      );
      expect(result).toEqual({
        userId: 'user-1',
        email: 'test@example.com',
        status: AuthUserStatus.INVITED,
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

  describe('login', () => {
    it('should throw UNAUTHORIZED when user not found', async () => {
      authUserRepo.findOne.mockResolvedValue(null);

      await expect(
        controller.login({ email: 'nobody@example.com', password: 'secret' }),
      ).rejects.toThrow(RpcException);
    });

    it('should return mfa_required when user has MFA enabled', async () => {
      authUserRepo.findOne.mockResolvedValue({
        id: 'user-1',
        email: 'mfa@example.com',
        passwordHash: 'hash',
        status: AuthUserStatus.ACTIVE,
        mfaEnabled: true,
        lockedUntil: null,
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
      expect(tokenService.generateMfaToken).toHaveBeenCalledWith('user-1');
    });

    it('should throw ACCOUNT_SUSPENDED when status is not active', async () => {
      authUserRepo.findOne.mockResolvedValue({
        id: 'user-1',
        email: 'invited@example.com',
        passwordHash: 'hash',
        status: AuthUserStatus.INVITED,
        mfaEnabled: false,
        lockedUntil: null,
      });
      passwordService.verifyPassword.mockResolvedValue(true);

      await expect(
        controller.login({ email: 'invited@example.com', password: 'secret' }),
      ).rejects.toThrow(RpcException);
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

    it('should throw when token is blacklisted', async () => {
      tokenService.verifyAccessToken.mockReturnValue({
        sub: 'u',
        org: 'o',
        role: 'employee',
        jti: 'j',
      });
      redis.get.mockResolvedValue('1');

      await expect(
        controller.validateToken({ accessToken: 'token' }),
      ).rejects.toThrow(RpcException);
    });
  });

  describe('inviteAccept', () => {
    it('should return valid: true with orgId, email, role when token found', async () => {
      invitationRepo.findOne.mockResolvedValue({
        orgId: 'org-1',
        email: 'invited@example.com',
        role: 'employee',
        expiresAt: new Date(Date.now() + 3600000),
      });

      const result = await controller.inviteAccept({ token: 'some-token' });

      expect(result).toEqual({
        valid: true,
        orgId: 'org-1',
        email: 'invited@example.com',
        role: 'employee',
      });
    });

    it('should return valid: false when token not found', async () => {
      invitationRepo.findOne.mockResolvedValue(null);

      const result = await controller.inviteAccept({ token: 'bad-token' });

      expect(result).toEqual({ valid: false });
    });
  });
});

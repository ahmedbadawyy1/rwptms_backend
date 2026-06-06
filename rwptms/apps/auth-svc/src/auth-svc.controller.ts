import { Controller } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { Inject } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { AuthUser, AuthUserStatus } from './entities/auth-user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { InvitationToken } from './entities/invitation-token.entity';
import { PasswordService } from './services/password.service';
import { SessionManagementError, TokenService } from './services/token.service';
import { MfaService } from './services/mfa.service';
import { MailService } from './services/mail.service';
import { RedisService } from './services/redis.service';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import {
  getPublicAppUrl,
  getRequiredConfig,
  joinUrl,
  type UserRole,
} from '@rwptms/shared';

const FAILED_ATTEMPTS_KEY = (userId: string) => `failed_attempts:${userId}`;
const FAILED_ATTEMPTS_TTL = 30 * 60;
const MAX_FAILED_ATTEMPTS = 10;
const LOCK_DURATION_MS = 30 * 60 * 1000;
const PROGRESSIVE_DELAY_BASE_MS = 200;
const PROGRESSIVE_DELAY_AFTER_ATTEMPTS = 3;

function defaultOrgNameFromEmail(email: string): string {
  const local = email.split('@')[0]?.trim();
  if (!local) return 'My Workspace';
  return `${local}'s Workspace`;
}

export interface RegisterPayload {
  email: string;
  password: string;
  orgName?: string;
  firstName?: string;
  lastName?: string;
  timezone?: string;
}

export interface LoginPayload {
  email: string;
  password: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface RefreshPayload {
  refreshToken: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ValidateTokenPayload {
  accessToken: string;
}

export interface LogoutPayload {
  userId?: string;
  refreshToken?: string;
  accessToken?: string;
}

export interface MfaVerifyPayload {
  userId: string;
  code: string;
}

export interface MfaChallengePayload {
  mfaToken: string;
  code: string;
  /** Optional; server resolves org from user-svc when omitted (same as password login). */
  orgId?: string;
  role?: UserRole;
  ipAddress?: string;
  userAgent?: string;
}

export interface ForgotPasswordPayload {
  email: string;
  ipAddress?: string;
}

export interface ResetPasswordPayload {
  token: string;
  newPassword: string;
}

export interface InviteAcceptPayload {
  token: string;
  password: string;
  firstName?: string;
  lastName?: string;
}

@Controller()
export class AuthSvcController {
  constructor(
    @InjectRepository(AuthUser)
    private readonly authUserRepo: Repository<AuthUser>,
    @InjectRepository(PasswordResetToken)
    private readonly passwordResetRepo: Repository<PasswordResetToken>,
    @InjectRepository(InvitationToken)
    private readonly invitationRepo: Repository<InvitationToken>,
    private readonly passwordService: PasswordService,
    private readonly tokenService: TokenService,
    private readonly mfaService: MfaService,
    private readonly mailService: MailService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  @MessagePattern(NATS_PATTERNS.AUTH.REGISTER)
  async register(@Payload() payload: RegisterPayload) {
    try {
      const { email, password, orgName, firstName, lastName, timezone } =
        payload;
      const existing = await this.authUserRepo.findOne({
        where: { email: email.toLowerCase() },
      });
      if (existing) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Email already registered',
        });
      }
      const passwordHash = await this.passwordService.hashPassword(password);
      const user = await this.authUserRepo.save({
        email: email.toLowerCase(),
        passwordHash,
        status: AuthUserStatus.ACTIVE,
      });
      this.eventClient.emit('user.registered', {
        userId: user.id,
        email: user.email,
        status: user.status,
      });

      if (orgName?.trim()) {
        const created = (await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.CREATE_ORG_AND_USER, {
            orgName: orgName.trim(),
            userId: user.id,
            email: user.email,
            firstName: firstName?.trim(),
            lastName: lastName?.trim(),
            timezone: timezone?.trim() || undefined,
          }),
        )) as { orgId: string; organization?: { plan?: string } };
        const pair = await this.tokenService.generateTokenPair(
          user.id,
          created.orgId,
          'org_admin' as UserRole,
          undefined,
          undefined,
          created.organization?.plan ?? null,
        );
        return {
          userId: user.id,
          email: user.email,
          status: user.status,
          accessToken: pair.accessToken,
          refreshToken: pair.refreshToken,
          expiresIn: pair.expiresIn,
        };
      }

      return { userId: user.id, email: user.email, status: user.status };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      if (e instanceof QueryFailedError) {
        const msg = e.message;
        if (/relation .* does not exist/i.test(msg)) {
          throw new RpcException({
            code: 'SERVICE_UNAVAILABLE',
            message:
              'Database schema is missing (tables not created). Generate and run TypeORM migrations, or use a database that already has the auth/user schema.',
          });
        }
        throw new RpcException({
          code: 'INTERNAL_ERROR',
          message:
            process.env.NODE_ENV === 'production'
              ? 'Database error during registration'
              : msg,
        });
      }
      if (e instanceof Error && /relation .* does not exist/i.test(e.message)) {
        throw new RpcException({
          code: 'SERVICE_UNAVAILABLE',
          message:
            'Database schema is missing (tables not created). Generate and run TypeORM migrations for the user service, or provision the schema.',
        });
      }
      throw e;
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LOGIN)
  async login(@Payload() payload: LoginPayload) {
    try {
      const { email, password, ipAddress, userAgent } = payload;
      const user = await this.authUserRepo.findOne({
        where: { email: email.toLowerCase() },
      });
      if (!user) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid credentials',
        });
      }

      const failedKey = FAILED_ATTEMPTS_KEY(user.id);
      let attempts = parseInt((await this.redis.get(failedKey)) ?? '0', 10);
      if (attempts >= PROGRESSIVE_DELAY_AFTER_ATTEMPTS) {
        const delay =
          PROGRESSIVE_DELAY_BASE_MS *
          (attempts - PROGRESSIVE_DELAY_AFTER_ATTEMPTS + 1);
        await new Promise((r) => setTimeout(r, Math.min(delay, 5000)));
      }

      const valid = await this.passwordService.verifyPassword(
        password,
        user.passwordHash,
      );
      if (!valid) {
        attempts = await this.redis.incr(failedKey);
        if (attempts === 1)
          await this.redis.expire(failedKey, FAILED_ATTEMPTS_TTL);
        if (attempts >= MAX_FAILED_ATTEMPTS) {
          await this.authUserRepo.update(
            { id: user.id },
            {
              lockedUntil: new Date(Date.now() + LOCK_DURATION_MS),
              failedLoginAttempts: user.failedLoginAttempts + attempts,
            },
          );
          throw new RpcException({
            code: 'UNAUTHORIZED',
            message: 'Invalid credentials',
          });
        }
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid credentials',
        });
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Account temporarily locked',
        });
      }

      if (user.status !== AuthUserStatus.ACTIVE) {
        throw new RpcException({
          code: 'ACCOUNT_SUSPENDED',
          message: 'Account is not active',
        });
      }

      await this.redis.del(failedKey);
      await this.authUserRepo.update(
        { id: user.id },
        { lastLoginAt: new Date(), lockedUntil: null, failedLoginAttempts: 0 },
      );

      if (user.mfaEnabled) {
        const mfaToken = this.tokenService.generateMfaToken(user.id);
        return {
          status: 'mfa_required',
          mfa_token: mfaToken,
        };
      }

      const { orgId, role, orgPlan } = await this.resolveOrgIdAndRoleForSession(
        user,
        {
          orgIdHint: (payload as unknown as { orgId?: string }).orgId,
          roleHint: (payload as unknown as { role?: UserRole }).role,
        },
      );
      const pair = await this.tokenService.generateTokenPair(
        user.id,
        orgId,
        role,
        ipAddress,
        userAgent,
        orgPlan,
      );
      this.eventClient.emit('audit.log', {
        action: 'login',
        userId: user.id,
        ipAddress,
        userAgent,
      });
      return {
        accessToken: pair.accessToken,
        refreshToken: pair.refreshToken,
        expiresIn: pair.expiresIn,
      };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      const message = e instanceof Error ? e.message : 'Login failed';
      throw new RpcException({ code: 'INTERNAL_ERROR', message });
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.REFRESH)
  async refresh(@Payload() payload: RefreshPayload) {
    try {
      const refreshToken =
        payload.refreshToken ??
        (payload as unknown as { refresh_token?: string }).refresh_token;
      if (!refreshToken) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'refresh_token is required',
        });
      }
      const pair = await this.tokenService.rotateRefreshToken(
        refreshToken,
        payload.ipAddress,
        payload.userAgent,
      );
      if (!pair) {
        throw new RpcException({
          code: 'REFRESH_TOKEN_INVALID',
          message: 'Invalid or reused refresh token',
        });
      }
      return pair;
    } catch (e) {
      if (e instanceof RpcException) throw e;
      const message = e instanceof Error ? e.message : 'Refresh failed';
      throw new RpcException({ code: 'INTERNAL_ERROR', message });
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.VALIDATE_TOKEN)
  async validateToken(@Payload() payload: ValidateTokenPayload) {
    try {
      const decoded = this.tokenService.verifyAccessToken(payload.accessToken);
      const blacklisted = await this.redis.get(`blacklist:${decoded.jti}`);
      if (blacklisted) {
        throw new RpcException({
          code: 'TOKEN_REVOKED',
          message: 'Token revoked',
        });
      }
      return {
        userId: decoded.sub,
        orgId: decoded.org,
        role: decoded.role,
        ...(decoded.orgPlan != null ? { orgPlan: decoded.orgPlan } : {}),
      };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      throw new RpcException({
        code: 'TOKEN_EXPIRED',
        message: 'Invalid or expired token',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LOGOUT)
  async logout(@Payload() payload: LogoutPayload) {
    try {
      if (payload.userId && !payload.refreshToken) {
        await this.tokenService.revokeAllUserTokens(payload.userId);
        return { success: true };
      }
      if (!payload.refreshToken) {
        return { success: true };
      }
      let accessJti: string | undefined;
      try {
        if (payload.accessToken) {
          const decoded = this.tokenService.verifyAccessToken(
            payload.accessToken,
          );
          accessJti = decoded.jti;
        }
      } catch {
        accessJti = undefined;
      }
      await this.tokenService.revokeRefreshTokenAndBlacklistAccess(
        payload.refreshToken,
        accessJti ?? uuidv4(),
      );
      return { success: true };
    } catch (e) {
      if (e instanceof RpcException) throw e;
      const message = e instanceof Error ? e.message : 'Logout failed';
      throw new RpcException({ code: 'INTERNAL_ERROR', message });
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LOGOUT_ALL)
  async logoutAll(@Payload() payload: { userId: string }) {
    await this.tokenService.revokeAllUserTokens(payload.userId);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LIST_SESSIONS)
  async listSessions(
    @Payload()
    payload: { userId: string; currentSessionId?: string },
  ) {
    return this.tokenService.listActiveSessions(
      payload.userId,
      payload.currentSessionId,
    );
  }

  @MessagePattern(NATS_PATTERNS.AUTH.REVOKE_OTHER_SESSIONS)
  async revokeOtherSessions(
    @Payload()
    payload: {
      userId: string;
      refreshToken: string;
      accessJti: string;
    },
  ) {
    try {
      return await this.tokenService.revokeOtherSessions(
        payload.userId,
        payload.refreshToken,
        payload.accessJti,
      );
    } catch (e) {
      if (e instanceof SessionManagementError) {
        throw new RpcException({ code: e.code, message: e.message });
      }
      throw e;
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.REVOKE_SESSION)
  async revokeSession(
    @Payload()
    payload: {
      userId: string;
      sessionId: string;
      currentSessionId?: string;
    },
  ) {
    try {
      return await this.tokenService.revokeSessionById(
        payload.userId,
        payload.sessionId,
        payload.currentSessionId,
      );
    } catch (e) {
      if (e instanceof SessionManagementError) {
        throw new RpcException({ code: e.code, message: e.message });
      }
      throw e;
    }
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_SETUP)
  async mfaSetup(@Payload() payload: { userId: string; email?: string }) {
    let email = payload.email;
    if (!email) {
      const user = await this.authUserRepo.findOne({
        where: { id: payload.userId },
      });
      email = user?.email ?? payload.userId;
    }
    return this.mfaService.generateMfaSecret(payload.userId, email);
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_STATUS)
  async mfaStatus(@Payload() payload: { userId: string }) {
    const user = await this.authUserRepo.findOne({
      where: { id: payload.userId },
    });
    return { mfaEnabled: !!user?.mfaEnabled };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_VERIFY)
  async mfaVerify(@Payload() payload: MfaVerifyPayload) {
    const ok = await this.mfaService.verifyTotpCode(
      payload.userId,
      payload.code,
    );
    if (!ok) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid MFA code',
      });
    }
    await this.mfaService.setMfaEnabled(payload.userId, true);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_DISABLE)
  async mfaDisable(@Payload() payload: { userId: string }) {
    await this.mfaService.setMfaEnabled(payload.userId, false);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_CHALLENGE)
  async mfaChallenge(@Payload() payload: MfaChallengePayload) {
    const mfaToken =
      payload.mfaToken ??
      (payload as unknown as { mfa_token?: string }).mfa_token;
    if (!mfaToken) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'mfa_token is required',
      });
    }
    let payloadDecoded: { sub: string };
    try {
      payloadDecoded = this.tokenService.verifyMfaToken(mfaToken);
    } catch {
      throw new RpcException({
        code: 'TOKEN_EXPIRED',
        message: 'MFA challenge expired',
      });
    }
    let ok = await this.mfaService.verifyTotpCode(
      payloadDecoded.sub,
      payload.code,
    );
    if (!ok) {
      const emailOtpKey = `mfa_otp:${payloadDecoded.sub}`;
      const storedCode = await this.redis.get(emailOtpKey);
      if (storedCode && storedCode === payload.code) {
        await this.redis.del(emailOtpKey);
        ok = true;
      }
    }
    if (!ok) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid MFA code',
      });
    }
    const user = await this.authUserRepo.findOne({
      where: { id: payloadDecoded.sub },
    });
    if (!user)
      throw new RpcException({ code: 'NOT_FOUND', message: 'User not found' });
    const { orgId, role, orgPlan } = await this.resolveOrgIdAndRoleForSession(
      user,
      {
        orgIdHint: payload.orgId,
        roleHint: payload.role,
      },
    );
    return this.tokenService.generateTokenPair(
      user.id,
      orgId,
      role,
      payload.ipAddress,
      payload.userAgent,
      orgPlan,
    );
  }

  /**
   * Same rules as password login: optional client org/role hints; otherwise resolve
   * via user-svc (GET_ORG_ID_FOR_USER, then CREATE_ORG_AND_USER) so MFA never
   * issues tokens with org: "" when the user can be linked to an org.
   */
  private async resolveOrgIdAndRoleForSession(
    user: AuthUser,
    options: { orgIdHint?: string; roleHint?: UserRole },
  ): Promise<{ orgId: string; role: UserRole; orgPlan: string | null }> {
    let orgId = options.orgIdHint?.trim() ?? '';
    let role = (options.roleHint ?? 'employee') as UserRole;
    let orgPlan: string | null = null;
    if (!orgId) {
      const res = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.id,
        }),
      ).catch(() => ({ orgId: null }));
      if (res?.orgId) {
        orgId = res.orgId;
        // IMPORTANT: role must come from user-svc (DB), never hardcode org_admin.
        // Otherwise all users become org_admin as soon as they belong to an org.
        role = (res as { role?: UserRole | null }).role ?? role;
        orgPlan =
          (res as { orgPlan?: string | null }).orgPlan != null
            ? String((res as { orgPlan?: string | null }).orgPlan)
            : null;
      } else {
        const created = await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.CREATE_ORG_AND_USER, {
            orgName: defaultOrgNameFromEmail(user.email),
            userId: user.id,
            email: user.email,
          }),
        ).catch(() => null);
        if (created?.orgId) {
          orgId = created.orgId;
          // First user of a brand new org is org_admin by definition.
          role = 'org_admin' as UserRole;
          orgPlan =
            (created as { organization?: { plan?: string } }).organization
              ?.plan ?? null;
        }
      }
    }
    return { orgId, role, orgPlan };
  }

  private static readonly MFA_OTP_TTL_SEC = 5 * 60; // 5 minutes

  @MessagePattern(NATS_PATTERNS.AUTH.MFA_SEND_OTP)
  async mfaSendOtp(
    @Payload() payload: { mfaToken?: string; mfa_token?: string },
  ) {
    const mfaToken = payload.mfaToken ?? payload.mfa_token;
    if (!mfaToken) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'mfa_token is required',
      });
    }
    let payloadDecoded: { sub: string };
    try {
      payloadDecoded = this.tokenService.verifyMfaToken(mfaToken);
    } catch {
      throw new RpcException({
        code: 'TOKEN_EXPIRED',
        message: 'MFA challenge expired',
      });
    }
    const user = await this.authUserRepo.findOne({
      where: { id: payloadDecoded.sub },
    });
    if (!user)
      throw new RpcException({ code: 'NOT_FOUND', message: 'User not found' });
    const code = String(Math.floor(100_000 + Math.random() * 900_000)); // 6 digits
    const emailOtpKey = `mfa_otp:${user.id}`;
    await this.redis.set(emailOtpKey, code, AuthSvcController.MFA_OTP_TTL_SEC);
    if (this.mailService.isConfigured()) {
      await this.mailService.sendMfaOtpEmail(user.email, code, 5);
    }
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.FORGOT_PASSWORD)
  async forgotPassword(@Payload() payload: ForgotPasswordPayload) {
    const user = await this.authUserRepo.findOne({
      where: { email: payload.email.toLowerCase() },
    });
    if (!user) {
      return { success: true };
    }
    const rawToken = uuidv4() + uuidv4().replace(/-/g, '');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await this.passwordResetRepo.save({
      userId: user.id,
      tokenHash,
      expiresAt,
      ipAddress: payload.ipAddress ?? null,
    });
    const resetBaseUrlOverride =
      (payload as ForgotPasswordPayload & { resetBaseUrl?: string })
        .resetBaseUrl;
    const resetBaseUrl =
      resetBaseUrlOverride ||
      this.config.get<string>('RESET_PASSWORD_BASE_URL') ||
      getPublicAppUrl(this.config) ||
      getRequiredConfig(this.config, 'RESET_PASSWORD_BASE_URL', {
        productionOnly: true,
        fallback: 'http://localhost:5173',
      });
    const resetLink = `${joinUrl(resetBaseUrl, 'reset')}?token=${rawToken}`;
    this.eventClient.emit('email.send', {
      to: user.email,
      template: 'forgot-password',
      context: { resetLink, expiresIn: 60 },
    });
    if (this.mailService.isConfigured()) {
      await this.mailService.sendForgotPasswordEmail(user.email, resetLink, 60);
    }
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.PASSWORD_RESET)
  async passwordReset(@Payload() payload: ResetPasswordPayload) {
    const tokenHash = createHash('sha256').update(payload.token).digest('hex');
    const row = await this.passwordResetRepo.findOne({
      where: { tokenHash },
      relations: ['user'],
    });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired reset token',
      });
    }
    const hash = await this.passwordService.hashPassword(payload.newPassword);
    await this.authUserRepo.update({ id: row.userId }, { passwordHash: hash });
    await this.passwordResetRepo.update({ id: row.id }, { usedAt: new Date() });
    await this.tokenService.revokeAllUserTokens(row.userId);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.CHANGE_PASSWORD)
  async changePassword(
    @Payload()
    payload: {
      userId: string;
      currentPassword: string;
      newPassword: string;
    },
  ) {
    const user = await this.authUserRepo.findOne({
      where: { id: payload.userId },
    });
    if (!user) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid credentials',
      });
    }
    const valid = await this.passwordService.verifyPassword(
      payload.currentPassword,
      user.passwordHash,
    );
    if (!valid) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid credentials',
      });
    }
    const hash = await this.passwordService.hashPassword(payload.newPassword);
    await this.authUserRepo.update(
      { id: payload.userId },
      { passwordHash: hash },
    );
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.REVOKE_USER)
  async revokeUser(@Payload() payload: { userId: string }) {
    await this.tokenService.revokeAllUserTokens(payload.userId);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.INVITE_CREATE)
  async inviteCreate(
    @Payload() payload: { orgId: string; email: string; role: string },
  ) {
    const rawToken = uuidv4() + uuidv4().replace(/-/g, '');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await this.invitationRepo.save({
      tokenHash,
      orgId: payload.orgId,
      email: payload.email.toLowerCase(),
      role: payload.role as UserRole,
      expiresAt,
    });
    return { token: rawToken };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.INVITE_ACCEPT)
  async inviteAccept(@Payload() payload: InviteAcceptPayload) {
    const tokenHash = createHash('sha256').update(payload.token).digest('hex');
    const inv = await this.invitationRepo.findOne({
      where: { tokenHash },
    });
    if (!inv || inv.expiresAt < new Date()) {
      return { valid: false };
    }
    const invitedLookup = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_INVITED_USER_FOR_ACCEPT, {
        orgId: inv.orgId,
        email: inv.email,
      }),
    ).catch(() => ({ user: null }));
    const invitedUser = (invitedLookup as { user?: { id: string } | null })
      .user;
    if (!invitedUser) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Invited user not found',
      });
    }

    const passwordHash = await this.passwordService.hashPassword(
      payload.password,
    );
    const existingAuthUser = await this.authUserRepo.findOne({
      where: { email: inv.email.toLowerCase() },
    });

    if (existingAuthUser && existingAuthUser.id !== invitedUser.id) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Email already belongs to another account',
      });
    }

    if (existingAuthUser) {
      await this.authUserRepo.update(
        { id: existingAuthUser.id },
        {
          passwordHash,
          status: AuthUserStatus.ACTIVE,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      );
    } else {
      await this.authUserRepo.save({
        id: invitedUser.id,
        email: inv.email.toLowerCase(),
        passwordHash,
        status: AuthUserStatus.ACTIVE,
      });
    }

    await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.ACTIVATE_INVITED_USER, {
        userId: invitedUser.id,
        orgId: inv.orgId,
        email: inv.email,
        role: inv.role,
        firstName: payload.firstName,
        lastName: payload.lastName,
      }),
    );

    await this.invitationRepo.delete({ id: inv.id });

    return {
      valid: true,
      orgId: inv.orgId,
      email: inv.email,
      role: inv.role,
    };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.INVITE_REVOKE)
  async inviteRevoke(@Payload() payload: { orgId: string; email: string }) {
    await this.invitationRepo.delete({
      orgId: payload.orgId,
      email: payload.email.toLowerCase(),
    });
    return { success: true };
  }
}

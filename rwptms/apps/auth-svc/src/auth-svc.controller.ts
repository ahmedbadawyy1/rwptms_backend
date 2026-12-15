import { Controller } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { Inject } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { AuthUser, AuthUserStatus } from './entities/auth-user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { InvitationToken } from './entities/invitation-token.entity';
import { PasswordService } from './services/password.service';
import { SessionManagementError, TokenService, type AccessPayload } from './services/token.service';
import { MfaService } from './services/mfa.service';
import { MailService } from './services/mail.service';
import { RedisService } from './services/redis.service';
import { EnterpriseAuthService } from './services/enterprise-auth.service';
import { ApiKeyService } from './services/api-key.service';
import { OAuthService } from './services/oauth.service';
import { MeetOidcService } from './services/meet-oidc.service';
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
  orgId?: string;
  workspaceSlug?: string;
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
  orgId?: string;
  workspaceSlug?: string;
  role?: UserRole;
  ipAddress?: string;
  userAgent?: string;
}

interface MembershipSessionView {
  orgId: string;
  orgName: string;
  slug: string;
  role: UserRole;
  userId: string;
  workspaceUrl: string;
  status?: string;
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
    private readonly enterpriseAuth: EnterpriseAuthService,
    private readonly apiKeyService: ApiKeyService,
    private readonly oauthService: OAuthService,
    private readonly meetOidcService: MeetOidcService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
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
        )) as { orgId: string; slug?: string; organization?: { plan?: string; slug?: string } };
        const orgSlug = created.slug ?? created.organization?.slug ?? '';
        const rootDomain = this.config.get<string>('ROOT_DOMAIN') ?? 'taskio.digital';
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
          orgId: created.orgId,
          slug: orgSlug,
          workspaceUrl: orgSlug ? `https://${orgSlug}.${rootDomain}` : undefined,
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
      const { email, password, ipAddress, userAgent, workspaceSlug } = payload;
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

      const loginPayload = payload as LoginPayload & { orgId?: string };
      const resolution = await this.resolveMembershipForLogin(user, {
        orgId: loginPayload.orgId,
        workspaceSlug: workspaceSlug?.trim() || undefined,
      });

      if (resolution.kind === 'org_selection_required') {
        return {
          status: 'org_selection_required',
          login_session: resolution.loginSession,
          memberships: resolution.memberships,
        };
      }

      const tokens = await this.issueTokensForMembership(
        user,
        resolution.membership,
        ipAddress,
        userAgent,
      );
      this.eventClient.emit('audit.log', {
        action: 'login',
        userId: user.id,
        ipAddress,
        userAgent,
      });
      return tokens;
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
        (orgId) => this.fetchBillingClaims(orgId),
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

    const resolution = await this.resolveMembershipForLogin(user, {
      orgId: payload.orgId,
      workspaceSlug: payload.workspaceSlug?.trim() || undefined,
    });

    if (resolution.kind === 'org_selection_required') {
      return {
        status: 'org_selection_required',
        login_session: resolution.loginSession,
        memberships: resolution.memberships,
      };
    }

    return this.issueTokensForMembership(
      user,
      resolution.membership,
      payload.ipAddress,
      payload.userAgent,
    );
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LOGIN_SELECT_ORG)
  async loginSelectOrg(
    @Payload()
    payload: {
      loginSession: string;
      orgId: string;
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    let authUserId: string;
    try {
      authUserId = this.tokenService.verifyLoginSessionToken(
        payload.loginSession,
      ).authUserId;
    } catch {
      throw new RpcException({
        code: 'TOKEN_EXPIRED',
        message: 'Login session expired — sign in again',
      });
    }
    const authUser = await this.authUserRepo.findOne({
      where: { id: authUserId },
    });
    if (!authUser || authUser.status !== AuthUserStatus.ACTIVE) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid login session',
      });
    }
    const resolution = await this.resolveMembershipForLogin(authUser, {
      orgId: payload.orgId,
    });
    if (resolution.kind !== 'selected') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a member of this organization',
      });
    }
    return this.issueTokensForMembership(
      authUser,
      resolution.membership,
      payload.ipAddress,
      payload.userAgent,
    );
  }

  @MessagePattern(NATS_PATTERNS.AUTH.LIST_MEMBERSHIPS)
  async listMemberships(@Payload() payload: { membershipUserId: string }) {
    const resolved = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.RESOLVE_AUTH_USER_ID, {
        membershipUserId: payload.membershipUserId,
      }),
    ).catch(() => ({ authUserId: payload.membershipUserId }));
    const authUserId = resolved?.authUserId ?? payload.membershipUserId;
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_MEMBERSHIPS_FOR_AUTH_USER, {
        authUserId,
        loginEligible: true,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.AUTH.SWITCH_ORG)
  async switchOrg(
    @Payload()
    payload: {
      membershipUserId: string;
      orgId: string;
      refreshToken?: string;
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    const resolved = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.RESOLVE_AUTH_USER_ID, {
        membershipUserId: payload.membershipUserId,
      }),
    ).catch(() => ({ authUserId: payload.membershipUserId }));
    const authUserId = resolved?.authUserId ?? payload.membershipUserId;
    const authUser = await this.authUserRepo.findOne({
      where: { id: authUserId },
    });
    if (!authUser || authUser.status !== AuthUserStatus.ACTIVE) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid session',
      });
    }
    if (payload.refreshToken) {
      await this.tokenService.revokeRefreshTokenAndBlacklistAccess(
        payload.refreshToken,
        uuidv4(),
      );
    }
    const resolution = await this.resolveMembershipForLogin(authUser, {
      orgId: payload.orgId,
    });
    if (resolution.kind !== 'selected') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a member of this organization',
      });
    }
    return this.issueTokensForMembership(
      authUser,
      resolution.membership,
      payload.ipAddress,
      payload.userAgent,
    );
  }

  /**
   * Same rules as password login: optional client org/role hints; otherwise resolve
   * via user-svc (GET_ORG_ID_FOR_USER, then CREATE_ORG_AND_USER) so MFA never
   * issues tokens with org: "" when the user can be linked to an org.
   */
  private async fetchBillingClaims(orgId: string): Promise<{
    subscriptionStatus: string | null;
    entitlements: string[] | null;
    orgPlan: string | null;
    trialEndsAt: string | null;
    quotas: AccessPayload['quotas'] | null;
  }> {
    try {
      const [entResult, usageResult] = await Promise.all([
        firstValueFrom(
          this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId }),
        ).catch(() => null),
        firstValueFrom(
          this.billingClient.send(NATS_PATTERNS.BILLING.GET_USAGE, { orgId }),
        ).catch(() => null),
      ]);
      const quotas = usageResult
        ? {
            seats: {
              used: usageResult.seats?.used ?? 0,
              limit: usageResult.seats?.limit ?? null,
            },
            projects: {
              used: usageResult.projects?.used ?? 0,
              limit: usageResult.projects?.limit ?? null,
            },
            storageGb: {
              used:
                Math.round(
                  ((usageResult.storage?.usedBytes ?? 0) /
                    (1024 * 1024 * 1024)) *
                    100,
                ) / 100,
              limit: usageResult.storage?.limitGb ?? null,
            },
          }
        : null;
      return {
        subscriptionStatus: entResult?.status ?? null,
        entitlements: (entResult?.features ?? [])
          .filter((f: { enabled: boolean }) => f.enabled)
          .map((f: { key: string }) => f.key),
        orgPlan: entResult?.planSlug ?? null,
        trialEndsAt: entResult?.trialEndsAt
          ? new Date(entResult.trialEndsAt).toISOString()
          : null,
        quotas,
      };
    } catch {
      return {
        subscriptionStatus: null,
        entitlements: null,
        orgPlan: null,
        trialEndsAt: null,
        quotas: null,
      };
    }
  }

  private async loadEligibleMemberships(
    authUserId: string,
  ): Promise<MembershipSessionView[]> {
    const list = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_MEMBERSHIPS_FOR_AUTH_USER, {
        authUserId,
        loginEligible: true,
      }),
    ).catch(() => ({ memberships: [] as MembershipSessionView[] }));
    let memberships = (list?.memberships ?? []) as MembershipSessionView[];

    if (memberships.length === 0) {
      const legacy = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: authUserId,
        }),
      ).catch(() => ({ orgId: null }));
      if (legacy?.orgId) {
        const full = await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.GET_MEMBERSHIP, {
            authUserId,
            orgId: legacy.orgId,
          }),
        ).catch(() => ({ membership: null }));
        if (full?.membership) {
          memberships = [full.membership as MembershipSessionView];
        }
      }
    }
    return memberships;
  }

  private async resolveMembershipForLogin(
    authUser: AuthUser,
    options: { orgId?: string; workspaceSlug?: string },
  ): Promise<
    | { kind: 'selected'; membership: MembershipSessionView }
    | {
        kind: 'org_selection_required';
        memberships: MembershipSessionView[];
        loginSession: string;
      }
  > {
    const memberships = await this.loadEligibleMemberships(authUser.id);

    if (memberships.length === 0) {
      throw new RpcException({
        code: 'NO_ORG_ACCESS',
        message: 'No active organization access for this account',
      });
    }

    const slug = options.workspaceSlug?.trim().toLowerCase();
    if (slug) {
      const match = memberships.find((m) => m.slug === slug);
      if (!match) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid credentials',
        });
      }
      return { kind: 'selected', membership: match };
    }

    const orgId = options.orgId?.trim();
    if (orgId) {
      const match = memberships.find((m) => m.orgId === orgId);
      if (!match) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'You are not a member of this organization',
        });
      }
      return { kind: 'selected', membership: match };
    }

    if (memberships.length === 1) {
      return { kind: 'selected', membership: memberships[0]! };
    }

    return {
      kind: 'org_selection_required',
      memberships,
      loginSession: this.tokenService.generateLoginSessionToken(authUser.id),
    };
  }

  private async issueTokensForMembership(
    authUser: AuthUser,
    membership: MembershipSessionView,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const billing = await this.fetchBillingClaims(membership.orgId);
    const pair = await this.tokenService.generateTokenPair(
      membership.userId,
      membership.orgId,
      membership.role as UserRole,
      ipAddress,
      userAgent,
      billing.orgPlan,
      billing.subscriptionStatus,
      billing.entitlements,
      authUser.id,
      billing.trialEndsAt,
      billing.quotas,
    );
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      expiresIn: pair.expiresIn,
      orgId: membership.orgId,
      slug: membership.slug,
      role: membership.role,
      workspaceUrl: membership.workspaceUrl,
    };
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
      await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.ACTIVATE_INVITED_USER, {
          userId: invitedUser.id,
          orgId: inv.orgId,
          email: inv.email,
          role: inv.role,
          firstName: payload.firstName,
          lastName: payload.lastName,
          authUserId: existingAuthUser.id,
        }),
      );
      if (payload.password) {
        await this.authUserRepo.update(
          { id: existingAuthUser.id },
          {
            passwordHash,
            status: AuthUserStatus.ACTIVE,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        );
      }
      await this.invitationRepo.delete({ id: inv.id });
      return {
        valid: true,
        orgId: inv.orgId,
        email: inv.email,
        role: inv.role,
        linkedExistingAccount: true,
      };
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

  /**
   * Platform-only: resolve or create auth identity for a tenant admin.
   * Does not create invitation rows — org must exist first (CREATE_TENANT_INVITE).
   */
  @MessagePattern(NATS_PATTERNS.AUTH_PROVISION.PROVISION_TENANT_ADMIN)
  async provisionTenantAdmin(
    @Payload()
    payload: {
      email: string;
      firstName?: string;
      lastName?: string;
    },
  ) {
    const email = payload.email.toLowerCase().trim();

    const existing = await this.authUserRepo.findOne({ where: { email } });
    if (existing) {
      return this.formatProvisionAuthResult(existing);
    }

    const tempPassword = uuidv4().replace(/-/g, '') + 'Aa1!';
    const passwordHash = await this.passwordService.hashPassword(tempPassword);
    try {
      const authUser = await this.authUserRepo.save(
        this.authUserRepo.create({
          email,
          passwordHash,
          status: AuthUserStatus.INVITED,
        }),
      );
      return {
        userId: authUser.id,
        email: authUser.email,
        linkedExistingAccount: false,
        tempPassword,
      };
    } catch (e) {
      if (e instanceof QueryFailedError) {
        const pgCode = (e.driverError as { code?: string })?.code;
        if (pgCode === '23505') {
          const raced = await this.authUserRepo.findOne({ where: { email } });
          if (raced) {
            return this.formatProvisionAuthResult(raced);
          }
        }
      }
      throw new RpcException({
        code: 'PROVISION_FAILED',
        message: 'Could not create the tenant admin account',
      });
    }
  }

  private formatProvisionAuthResult(user: AuthUser) {
    if (user.status === AuthUserStatus.SUSPENDED) {
      throw new RpcException({
        code: 'ACCOUNT_SUSPENDED',
        message:
          'This email belongs to a suspended account. Reactivate the account or use a different admin email.',
      });
    }
    return {
      userId: user.id,
      email: user.email,
      linkedExistingAccount: true,
    };
  }

  /** Remove a provisional auth user when org provisioning fails (INVITED only). */
  @MessagePattern(NATS_PATTERNS.AUTH_PROVISION.ROLLBACK_TENANT_ADMIN)
  async rollbackTenantAdmin(@Payload() payload: { userId: string }) {
    const user = await this.authUserRepo.findOne({
      where: { id: payload.userId },
    });
    if (!user || user.status !== AuthUserStatus.INVITED) {
      return { rolledBack: false };
    }
    await this.invitationRepo.delete({ email: user.email });
    await this.authUserRepo.delete({ id: user.id });
    return { rolledBack: true };
  }

  /** Create org-scoped invite for a new tenant admin after the org row exists. */
  @MessagePattern(NATS_PATTERNS.AUTH_PROVISION.CREATE_TENANT_INVITE)
  async createTenantInvite(
    @Payload()
    payload: {
      orgId: string;
      email: string;
      sendInviteEmail?: boolean;
    },
  ) {
    const email = payload.email.toLowerCase().trim();
    const rawToken = uuidv4() + uuidv4().replace(/-/g, '');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.invitationRepo.delete({ email, orgId: payload.orgId });
    await this.invitationRepo.save(
      this.invitationRepo.create({
        email,
        orgId: payload.orgId,
        role: 'org_admin' as UserRole,
        tokenHash,
        expiresAt,
      }),
    );

    if (payload.sendInviteEmail !== false && this.mailService.isConfigured()) {
      try {
        const appUrl = getPublicAppUrl(this.config) ?? 'https://app.taskio.digital';
        const inviteLink = joinUrl(appUrl, `/accept-invite?token=${rawToken}`);
        await this.mailService.sendForgotPasswordEmail(email, inviteLink);
      } catch {
        // Best-effort — provisioning still succeeds
      }
    }

    return { inviteToken: rawToken };
  }

  /**
   * When a subscription changes, invalidate all active sessions for the org
   * so the next token refresh picks up new entitlements and subscriptionStatus.
   */
  @MessagePattern('subscription.activated')
  @MessagePattern('subscription.updated')
  @MessagePattern('subscription.canceled')
  @MessagePattern('subscription.payment_failed')
  async handleSubscriptionEvent(@Payload() payload: { orgId?: string }) {
    if (!payload.orgId) return;
    this.eventClient.emit('entitlements.invalidate', { orgId: payload.orgId });
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.GET_IDP)
  async enterpriseGetIdp(@Payload() payload: { orgId: string }) {
    return this.enterpriseAuth.getIdp(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.UPSERT_IDP)
  async enterpriseUpsertIdp(
    @Payload() payload: { orgId: string } & Record<string, unknown>,
  ) {
    const { orgId, ...rest } = payload;
    return this.enterpriseAuth.upsertIdp(orgId, rest);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SSO_INITIATE)
  async enterpriseSsoInitiate(@Payload() payload: { orgSlug: string }) {
    return this.enterpriseAuth.initiateSso(payload.orgSlug);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SSO_CALLBACK)
  async enterpriseSsoCallback(
    @Payload()
    payload: {
      code: string;
      state: string;
      orgId: string;
    },
  ) {
    return this.enterpriseAuth.handleSsoCallback(payload);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SSO_SAML_ACS)
  async enterpriseSamlAcs(
    @Payload()
    payload: {
      orgId: string;
      samlResponse: string;
      relayState?: string;
    },
  ) {
    return this.enterpriseAuth.handleSamlAcs(payload);
  }

  @MessagePattern(NATS_PATTERNS.AUTH.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const { authUserIds } = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_AUTH_USER_IDS, {
        orgId: payload.orgId,
      }),
    );
    const sessions = await Promise.all(
      (authUserIds as string[]).map(async (authUserId) => ({
        authUserId,
        activeSessions: (await this.tokenService.listActiveSessions(authUserId)).length,
      })),
    );
    return { sessions, exportedAt: new Date().toISOString() };
  }

  @MessagePattern(NATS_PATTERNS.AUTH.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const { authUserIds } = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_AUTH_USER_IDS, {
        orgId: payload.orgId,
        callerService: 'auth-svc',
      }),
    );
    let revokedUsers = 0;
    let anonymizedUsers = 0;
    for (const authUserId of authUserIds as string[]) {
      await this.tokenService.revokeAllUserTokens(authUserId);
      revokedUsers += 1;
      const authUser = await this.authUserRepo.findOne({ where: { id: authUserId } });
      if (authUser) {
        authUser.email = `deleted-${authUserId}@anonymized.local`;
        authUser.status = AuthUserStatus.INACTIVE;
        await this.authUserRepo.save(authUser);
        anonymizedUsers += 1;
      }
    }
    return {
      deleted: true,
      orgId: payload.orgId,
      mode: 'anonymized',
      revokedUsers,
      anonymizedUsers,
    };
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_VALIDATE_TOKEN)
  async scimValidateToken(@Payload() payload: { token: string }) {
    return this.enterpriseAuth.validateScimToken(payload.token);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_LIST_USERS)
  async scimListUsers(
    @Payload() payload: { orgId: string; startIndex?: number; count?: number },
  ) {
    return this.enterpriseAuth.listScimUsers(
      payload.orgId,
      payload.startIndex ?? 1,
      payload.count ?? 100,
    );
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_USER)
  async scimUpsertUser(
    @Payload()
    payload: {
      orgId: string;
      scimUser: Record<string, unknown>;
      mode: 'create' | 'update';
    },
  ) {
    return this.enterpriseAuth.upsertScimUser(
      payload.orgId,
      payload.scimUser,
      payload.mode,
    );
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_LIST_GROUPS)
  async scimListGroups(
    @Payload() payload: { orgId: string; startIndex?: number; count?: number },
  ) {
    return this.enterpriseAuth.listScimGroups(
      payload.orgId,
      payload.startIndex ?? 1,
      payload.count ?? 100,
    );
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_GROUP)
  async scimUpsertGroup(
    @Payload()
    payload: {
      orgId: string;
      scimGroup: Record<string, unknown>;
      mode: 'create' | 'update';
    },
  ) {
    return this.enterpriseAuth.upsertScimGroup(
      payload.orgId,
      payload.scimGroup,
      payload.mode,
    );
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.SCIM_PATCH_GROUP)
  async scimPatchGroup(
    @Payload()
    payload: {
      orgId: string;
      groupId: string;
      operations: Array<{ op: string; path?: string; value?: unknown }>;
    },
  ) {
    return this.enterpriseAuth.patchScimGroup(
      payload.orgId,
      payload.groupId,
      payload.operations,
    );
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.API_KEY_CREATE)
  async apiKeyCreate(
    @Payload()
    payload: {
      orgId: string;
      name: string;
      scopes: string[];
      expiresAt?: string;
      createdBy?: string;
    },
  ) {
    return this.apiKeyService.createKey(payload);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.API_KEY_VALIDATE)
  async apiKeyValidate(@Payload() payload: { token: string }) {
    return this.apiKeyService.validateKey(payload.token);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.API_KEY_LIST)
  async apiKeyList(@Payload() payload: { orgId: string }) {
    return this.apiKeyService.listKeys(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.API_KEY_REVOKE)
  async apiKeyRevoke(@Payload() payload: { orgId: string; keyId: string }) {
    return this.apiKeyService.revokeKey(payload.orgId, payload.keyId);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.OAUTH_REGISTER_CLIENT)
  async oauthRegisterClient(
    @Payload()
    payload: {
      orgId: string;
      name: string;
      redirectUris: string[];
      scopes?: string[];
    },
  ) {
    return this.oauthService.registerClient(payload);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.OAUTH_AUTHORIZE)
  async oauthAuthorize(
    @Payload()
    payload: {
      clientId: string;
      userId: string;
      orgId: string;
      redirectUri: string;
      codeChallenge: string;
      codeChallengeMethod?: string;
      scopes?: string[];
    },
  ) {
    return this.oauthService.authorize(payload);
  }

  @MessagePattern(NATS_PATTERNS.ENTERPRISE.OAUTH_TOKEN)
  async oauthToken(
    @Payload()
    payload: {
      grantType: 'authorization_code';
      code: string;
      clientId: string;
      redirectUri: string;
      codeVerifier: string;
    },
  ) {
    return this.oauthService.exchangeToken(payload);
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MEET_ISSUE_TOKEN)
  meetIssueToken(@Payload() payload: { taskioIdentityId: string }) {
    if (!payload.taskioIdentityId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'taskioIdentityId is required',
      });
    }
    return this.tokenService.issueMeetToken(payload.taskioIdentityId.trim());
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MEET_VERIFY_OIDC)
  async meetVerifyOidc(
    @Payload() payload: { provider: 'GOOGLE' | 'MICROSOFT'; idToken: string },
  ) {
    return this.meetOidcService.verify(payload.provider, payload.idToken);
  }

  @MessagePattern(NATS_PATTERNS.AUTH.MEET_VALIDATE_TOKEN)
  meetValidateToken(@Payload() payload: { accessToken: string }) {
    try {
      const decoded = this.tokenService.verifyMeetToken(payload.accessToken);
      return {
        aud: 'meet',
        taskioIdentityId: decoded.taskioIdentityId,
        jti: decoded.jti,
      };
    } catch {
      throw new RpcException({
        code: 'TOKEN_EXPIRED',
        message: 'Invalid or expired meet token',
      });
    }
  }
}

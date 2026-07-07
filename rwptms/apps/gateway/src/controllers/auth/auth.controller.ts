import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey, AuditAction } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  RegisterDto,
  LoginDto,
  RefreshDto,
  MfaVerifyDto,
  MfaChallengeDto,
  MfaSendOtpDto,
  AcceptInviteDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ApiErrorResponseDto,
  GenericOkResponseDto,
  InviteAcceptResponseDto,
  MfaSetupResponseDto,
  RegisterSuccessResponseDto,
  TokenPairResponseDto,
  RevokeOtherSessionsDto,
  RevokeOtherSessionsResultDto,
  LoginSelectOrgDto,
  SwitchOrgDto,
} from './dto';
import { CommCollectionResponseDto } from '../comm/dto/responses.dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';

@ApiTags('Auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
  ) {}

  /**
   * NATS / Nest client errors nest payloads under `error`, `response`, `err`, or RpcException#getError().
   * Prefer the innermost object that defines both `code` and `message`.
   */
  private mapAuthClientError(err: unknown): { code: string; message: string } {
    const stringifyMsg = (m: unknown): string | undefined => {
      if (typeof m === 'string' && m.trim()) return m;
      if (Array.isArray(m)) return m.map(String).join('; ');
      return undefined;
    };

    const walk = (
      o: unknown,
      depth: number,
    ): { code: string; message: string } | null => {
      if (depth > 12 || !o || typeof o !== 'object') return null;
      const r = o as Record<string, unknown>;
      const child = r.error ?? r.response ?? r.err ?? r.data;
      if (child && child !== o) {
        const inner = walk(child, depth + 1);
        if (inner) return inner;
      }
      const msg = stringifyMsg(r.message);
      const code = typeof r.code === 'string' ? r.code : undefined;
      if (msg && code) return { code, message: msg };
      return null;
    };

    if (err instanceof RpcException) {
      const payload = err.getError();
      if (typeof payload === 'string') {
        return { code: 'INTERNAL_ERROR', message: payload };
      }
      if (payload && typeof payload === 'object') {
        const nested = walk(payload, 0);
        if (nested) return nested;
        const p = payload as Record<string, unknown>;
        const msg = stringifyMsg(p.message);
        if (msg) {
          return {
            code: (p.code as string) ?? 'INTERNAL_ERROR',
            message: msg,
          };
        }
      }
    }

    const fromWalk = walk(err, 0);
    if (fromWalk) return fromWalk;

    if (!err || typeof err !== 'object') {
      return {
        code: 'INTERNAL_ERROR',
        message:
          err instanceof Error ? err.message : 'An unexpected error occurred',
      };
    }
    const e = err as Record<string, unknown>;
    const fallback = stringifyMsg(e.message);
    return {
      code: (e.code as string) ?? 'INTERNAL_ERROR',
      message:
        fallback ??
        (err instanceof Error ? err.message : 'An unexpected error occurred'),
    };
  }

  private normalizeAuthTokens(data: unknown): unknown {
    if (!data || typeof data !== 'object') return data;
    const body = data as Record<string, unknown>;
    if ('accessToken' in body || 'refreshToken' in body) {
      const { accessToken, refreshToken, ...rest } = body as {
        accessToken?: string;
        refreshToken?: string;
        [k: string]: unknown;
      };
      return {
        ...rest,
        ...(accessToken && { access_token: accessToken }),
        ...(refreshToken && { refresh_token: refreshToken }),
      };
    }
    return body;
  }

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({
    summary: 'Register a new organization + admin user',
    description:
      'Creates an auth account, creates an organization profile in the user service, and (on success) returns a ready-to-use token pair for the new admin session.',
  })
  @ApiCreatedResponse({
    description: 'Organization and admin user created.',
    type: RegisterSuccessResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation error (for example invalid payload, duplicate constraints, or malformed fields).',
    type: ApiErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many registration attempts.',
    type: ApiErrorResponseDto,
  })
  async register(@Body() dto: RegisterDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.REGISTER, dto),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Register RPC error', err);
      const { code, message } = this.mapAuthClientError(err);
      throw new RpcException({ code, message });
    }
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  @ApiOperation({
    summary: 'Login with email and password',
    description:
      'Validates credentials, applies progressive delay / lockout after repeated failures, and returns either a JWT token pair or an MFA challenge (when MFA is enabled for the account).',
  })
  @ApiOkResponse({
    description:
      'On success, returns tokens; when MFA is enabled, returns status=mfa_required and an mfa_token.',
    schema: {
      oneOf: [
        {
          example: {
            success: true,
            data: {
              access_token:
                'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.access_payload.signature',
              refresh_token:
                'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.refresh_payload.signature',
              expiresIn: 900,
            },
          },
        },
        {
          example: {
            success: true,
            data: {
              status: 'org_selection_required',
              login_session: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.login_session',
              memberships: [
                {
                  orgId: '550e8400-e29b-41d4-a716-446655440001',
                  orgName: 'Acme Inc',
                  slug: 'acme-inc',
                  role: 'org_admin',
                  workspaceUrl: 'https://acme-inc.taskio.digital',
                },
              ],
            },
          },
        },
        {
          example: {
            success: true,
            data: {
              status: 'mfa_required',
              mfa_token:
                'mfa_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
            },
          },
        },
      ],
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid credentials, token expired, or account locked.',
    type: ApiErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Account suspended/inactive.',
    type: ApiErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many login attempts.',
    type: ApiErrorResponseDto,
  })
  @AuditAction('auth.login', 'auth')
  async login(
    @Body() dto: LoginDto,
    @Req() req: { workspaceSlug?: string | null; ip?: string; headers?: Record<string, string | string[]>; requestId?: string },
  ) {
    try {
      const workspaceSlug =
        dto.workspaceSlug?.trim() ||
        req.workspaceSlug?.trim() ||
        undefined;
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGIN, {
          email: dto.email,
          password: dto.password,
          orgId: dto.orgId,
          workspaceSlug,
          device_info: dto.device_info,
          ipAddress: req.ip,
          userAgent: req.headers?.['user-agent'],
        }),
      );
      const normalized =
        data && typeof data === 'object'
          ? this.normalizeAuthTokens(data)
          : data;
      return wrapResponse(normalized);
    } catch (err) {
      this.logger.warn('Login RPC error', err);
      const { code, message } = this.mapAuthClientError(err);
      throw new RpcException({ code, message });
    }
  }

  @Post('login/select-org')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete login after org picker (multi-org users)',
    description:
      'Exchange login_session from org_selection_required for workspace tokens.',
  })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Invalid or expired login_session.',
    type: ApiErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Not a member of the selected organization.',
    type: ApiErrorResponseDto,
  })
  async loginSelectOrg(
    @Body() dto: LoginSelectOrgDto,
    @Req() req: { ip?: string; headers?: Record<string, string | string[]> },
  ) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGIN_SELECT_ORG, {
          loginSession: dto.login_session,
          orgId: dto.orgId,
          ipAddress: req.ip,
          userAgent: req.headers?.['user-agent'],
        }),
      );
      return wrapResponse(this.normalizeAuthTokens(data));
    } catch (err) {
      const { code, message } = this.mapAuthClientError(err);
      throw new RpcException({ code, message });
    }
  }

  @Get('memberships')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List organizations the current user can access' })
  @ApiOkResponse({
    description: 'Active memberships for the authenticated global identity',
  })
  async listMemberships(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.LIST_MEMBERSHIPS, {
        membershipUserId: user.userId,
      }),
    );
    return wrapResponse(data);
  }

  @Post('switch-org')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Switch active organization (new JWT for target org)' })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiForbiddenResponse({
    description: 'Not a member of the target organization.',
    type: ApiErrorResponseDto,
  })
  async switchOrg(
    @Body() dto: SwitchOrgDto,
    @CurrentUser() user: IAuthUser,
    @Req() req: { ip?: string; headers?: Record<string, string | string[]> },
  ) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.SWITCH_ORG, {
          membershipUserId: user.userId,
          orgId: dto.orgId,
          refreshToken: dto.refresh_token,
          ipAddress: req.ip,
          userAgent: req.headers?.['user-agent'],
        }),
      );
      return wrapResponse(this.normalizeAuthTokens(data));
    } catch (err) {
      const { code, message } = this.mapAuthClientError(err);
      throw new RpcException({ code, message });
    }
  }

  @Post('refresh')
  @ApiOperation({
    summary: 'Rotate refresh token and issue a new access token',
    description:
      'Uses the provided refresh token to rotate tokens (prevents replay) and returns a new access/refresh pair.',
  })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Invalid, expired, or reused refresh token.',
    type: ApiErrorResponseDto,
  })
  async refresh(@Body() dto: RefreshDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.REFRESH, {
          refreshToken: dto.refresh_token,
        }),
      );
      const normalized =
        data && typeof data === 'object'
          ? (() => {
              const body = data as {
                accessToken?: string;
                refreshToken?: string;
                [k: string]: unknown;
              };
              const { accessToken, refreshToken, ...rest } = body;
              return {
                ...rest,
                ...(accessToken && { access_token: accessToken }),
                ...(refreshToken && { refresh_token: refreshToken }),
              };
            })()
          : data;
      return wrapResponse(normalized);
    } catch (err) {
      this.logger.warn('Refresh RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Logout current user (revoke tokens)',
    description:
      'Revokes all refresh tokens for the authenticated user (and blacklists access token JTIs when applicable).',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  @AuditAction('auth.logout', 'auth')
  async logout(@CurrentUser() user: IAuthUser) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGOUT, {
          userId: user.userId,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Logout RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List active login sessions',
    description:
      'Returns non-revoked refresh-token sessions for the current user. Pass `currentSessionId` (refresh token `jti`) to mark the current device.',
  })
  @ApiOkResponse({ type: CommCollectionResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  async listSessions(
    @CurrentUser() user: IAuthUser,
    @Query('currentSessionId') currentSessionId?: string,
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.LIST_SESSIONS, {
        userId: user.userId,
        currentSessionId: currentSessionId?.trim() || undefined,
      }),
    );
    return wrapResponse(data);
  }

  @Post('sessions/revoke-others')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Revoke all other login sessions (keep current)',
    description:
      'Use for “Cancel all sessions” in profile settings. Invalidates other devices/browsers but keeps the caller logged in.',
  })
  @ApiOkResponse({ type: RevokeOtherSessionsResultDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  async revokeOtherSessions(
    @CurrentUser() user: IAuthUser,
    @Body() dto: RevokeOtherSessionsDto,
  ) {
    if (!user.jti) {
      throw new BadRequestException('Current access token JTI is required');
    }
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.REVOKE_OTHER_SESSIONS, {
          userId: user.userId,
          refreshToken: dto.refresh_token,
          accessJti: user.jti,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Revoke-other-sessions RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Delete('sessions/:sessionId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Revoke one other login session',
    description:
      'Signs out a single device. Cannot revoke the current session (use logout instead).',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  async revokeSession(
    @CurrentUser() user: IAuthUser,
    @Param('sessionId') sessionId: string,
    @Query('currentSessionId') currentSessionId?: string,
  ) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.REVOKE_SESSION, {
          userId: user.userId,
          sessionId,
          currentSessionId: currentSessionId?.trim() || undefined,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Revoke-session RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Logout all sessions including current device',
    description:
      'Revokes every refresh token and blacklists all access tokens, including the caller. Use POST /auth/sessions/revoke-others to keep the current session.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  async logoutAll(@CurrentUser() user: IAuthUser) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGOUT_ALL, {
          userId: user.userId,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Logout-all RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({
    summary: 'Request a password reset email',
    description:
      'Always returns success (even if the email is unknown) to prevent user enumeration. When the account exists, a time-limited reset token is emailed.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiTooManyRequestsResponse({ type: ApiErrorResponseDto })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.FORGOT_PASSWORD, dto),
    );
    return wrapResponse(data);
  }

  @Post('reset-password')
  @ApiOperation({
    summary: 'Reset password using reset token',
    description:
      'Validates the reset token, updates the password hash, marks the token as used, and revokes existing sessions.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid or expired reset token.',
    type: ApiErrorResponseDto,
  })
  @AuditAction('auth.password_reset', 'auth')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    try {
      const payload = { token: dto.token, newPassword: dto.password };
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.PASSWORD_RESET, payload),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Reset password RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('mfa/setup')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_MFA)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start MFA setup (TOTP)',
    description:
      'Generates a new TOTP secret, returns an otpauth URI + QR code, and generates one-time backup codes. The client should immediately show and store backup codes securely.',
  })
  @ApiOkResponse({ type: MfaSetupResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  @ApiEntitlementForbiddenResponse()
  async mfaSetup(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_SETUP, {
        userId: user.userId,
      }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/verify')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_MFA)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Verify MFA code and enable MFA',
    description:
      'Verifies the provided 6-digit TOTP/backup code and sets MFA as enabled for the account.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid MFA code.',
    type: ApiErrorResponseDto,
  })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  @ApiEntitlementForbiddenResponse()
  async mfaVerify(@CurrentUser() user: IAuthUser, @Body() dto: MfaVerifyDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_VERIFY, {
        userId: user.userId,
        code: dto.code,
      }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/disable')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_MFA)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Disable MFA',
    description:
      'Disables MFA for the current account. After this, login will no longer require a second step.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing/invalid access token.' })
  @ApiEntitlementForbiddenResponse()
  async mfaDisable(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_DISABLE, {
        userId: user.userId,
      }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/challenge')
  @ApiOperation({
    summary: 'Complete MFA challenge (exchange mfa_token for session tokens)',
    description:
      'Verifies the MFA code for the user referenced by the mfa_token and, on success, issues an access/refresh token pair.',
  })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Invalid/expired mfa_token or wrong MFA code.',
    type: ApiErrorResponseDto,
  })
  async mfaChallenge(
    @Body() dto: MfaChallengeDto,
    @Req() req: { workspaceSlug?: string | null; ip?: string; headers?: Record<string, string | string[]> },
  ) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_CHALLENGE, {
          mfaToken: dto.mfa_token,
          code: dto.code,
          orgId: dto.orgId,
          workspaceSlug: dto.workspaceSlug?.trim() || req.workspaceSlug?.trim() || undefined,
          ipAddress: req.ip,
          userAgent: req.headers?.['user-agent'],
        }),
      );
      return wrapResponse(this.normalizeAuthTokens(data));
    } catch (err) {
      this.logger.warn('MFA challenge RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('mfa/send-otp')
  @ApiOperation({
    summary: 'Send MFA OTP (email)',
    description:
      'If email delivery is configured, sends a 6-digit OTP for the MFA challenge. This is an alternative to authenticator TOTP for the current MFA step.',
  })
  @ApiOkResponse({ type: GenericOkResponseDto })
  @ApiBadRequestResponse({
    description: 'Missing/invalid mfa_token.',
    type: ApiErrorResponseDto,
  })
  async mfaSendOtp(@Body() dto: MfaSendOtpDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_SEND_OTP, {
          mfa_token: dto.mfa_token,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('MFA send OTP RPC error', err);
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.statusCode as string) ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('invite/accept')
  @ApiOperation({
    summary: 'Accept an invitation (set password + activate user)',
    description:
      'Validates the invite token, sets the user password in auth service, activates the invited user in the user service, and returns invite details.',
  })
  @ApiOkResponse({ type: InviteAcceptResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid/expired invite token or email conflict.',
    type: ApiErrorResponseDto,
  })
  async inviteAccept(
    @Body() dto: AcceptInviteDto,
    @Req() req: {
      ip?: string;
      headers?: Record<string, string | string[]>;
      requestId?: string;
    },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_ACCEPT, dto),
    );
    const accept =
      data && typeof data === 'object'
        ? (data as {
            valid?: boolean;
            email?: string;
            orgId?: string;
            role?: string;
          })
        : null;

    if (!accept?.valid || !accept.email) {
      return wrapResponse(data, undefined, req.requestId);
    }

    try {
      const loginData = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGIN, {
          email: accept.email,
          password: dto.password,
          orgId: accept.orgId,
          ipAddress: req.ip,
          userAgent: req.headers?.['user-agent'],
        }),
      );
      const tokens = this.normalizeAuthTokens(loginData);
      return wrapResponse(
        {
          ...accept,
          ...(tokens && typeof tokens === 'object' ? tokens : {}),
        },
        undefined,
        req.requestId,
      );
    } catch (err) {
      this.logger.warn('Invite accept auto-login failed', err);
      return wrapResponse(
        { ...accept, loginRequired: true },
        undefined,
        req.requestId,
      );
    }
  }

  @Get('sso/:orgSlug/login')
  @ApiOperation({
    summary: 'Initiate Enterprise OIDC SSO',
    description: 'Returns IdP authorize URL for the given org slug.',
  })
  async ssoLogin(@Param('orgSlug') orgSlug: string) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SSO_INITIATE, { orgSlug }),
    );
    return wrapResponse(data);
  }

  @Post('sso/callback')
  @ApiOperation({
    summary: 'OIDC SSO callback',
    description:
      'Exchanges authorization code for workspace JWT pair. Production deployments must wire IdP token exchange.',
  })
  async ssoCallback(
    @Body()
    body: { code: string; state: string; orgId: string },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SSO_CALLBACK, body),
    );
    return wrapResponse(this.normalizeAuthTokens(data));
  }

  @Post('sso/saml/acs')
  @ApiOperation({
    summary: 'SAML SSO ACS',
    description: 'Validates SAML assertion and issues workspace JWT pair (JIT provisioning).',
  })
  async samlAcs(
    @Body()
    body: { orgId: string; SAMLResponse: string; RelayState?: string },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SSO_SAML_ACS, {
        orgId: body.orgId,
        samlResponse: body.SAMLResponse,
        relayState: body.RelayState,
      }),
    );
    return wrapResponse(this.normalizeAuthTokens(data));
  }
}

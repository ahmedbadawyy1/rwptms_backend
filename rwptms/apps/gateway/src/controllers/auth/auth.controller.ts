import {
  Body,
  Controller,
  Inject,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser } from '@rwptms/shared';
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
} from './dto';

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

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({ summary: 'Register new org and admin user' })
  @ApiResponse({ status: 201, description: 'Created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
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
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiResponse({
    status: 200,
    description:
      'Returns access_token and refresh_token, or status: mfa_required',
  })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({ status: 403, description: 'Account suspended' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async login(@Body() dto: LoginDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGIN, dto),
      );
      const normalized =
        data && typeof data === 'object'
          ? (() => {
              const body = data as Record<string, unknown>;
              // Preserve MFA flow shape; only normalize token field names when tokens are present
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
            })()
          : data;
      return wrapResponse(normalized);
    } catch (err) {
      this.logger.warn('Login RPC error', err);
      const { code, message } = this.mapAuthClientError(err);
      throw new RpcException({ code, message });
    }
  }

  @Post('refresh')
  @ApiOperation({ summary: 'Refresh access token' })
  @ApiResponse({
    status: 200,
    description: 'New access_token and refresh_token',
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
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
  @ApiOperation({ summary: 'Logout current session' })
  @ApiResponse({ status: 200, description: 'Logged out' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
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

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Logout all sessions for current user' })
  @ApiResponse({ status: 200, description: 'All sessions revoked' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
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
  @ApiOperation({ summary: 'Request password reset email' })
  @ApiResponse({ status: 200, description: 'Email sent if account exists' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.FORGOT_PASSWORD, dto),
    );
    return wrapResponse(data);
  }

  @Post('reset-password')
  @ApiOperation({ summary: 'Reset password with token from email' })
  @ApiResponse({ status: 200, description: 'Password updated' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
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
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Start MFA setup (returns secret and QR)' })
  @ApiResponse({ status: 200, description: 'MFA setup data' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async mfaSetup(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_SETUP, {
        userId: user.userId,
      }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/verify')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Verify TOTP and enable MFA' })
  @ApiResponse({ status: 200, description: 'MFA enabled' })
  @ApiResponse({ status: 400, description: 'Invalid code' })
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
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Disable MFA' })
  @ApiResponse({ status: 200, description: 'MFA disabled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async mfaDisable(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_DISABLE, {
        userId: user.userId,
      }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/challenge')
  @ApiOperation({ summary: 'MFA challenge (after login when mfa_required)' })
  @ApiResponse({ status: 200, description: 'Tokens on success' })
  @ApiResponse({ status: 401, description: 'Invalid code' })
  async mfaChallenge(@Body() dto: MfaChallengeDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_CHALLENGE, dto),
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
  @ApiOperation({ summary: 'Send OTP for MFA' })
  @ApiResponse({ status: 200, description: 'OTP sent' })
  @ApiResponse({ status: 400, description: 'Invalid mfa_token' })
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
  @ApiOperation({ summary: 'Accept invitation and set password' })
  @ApiResponse({ status: 200, description: 'Invitation accepted' })
  @ApiResponse({ status: 400, description: 'Invalid or expired invite' })
  async inviteAccept(@Body() dto: AcceptInviteDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_ACCEPT, dto),
    );
    return wrapResponse(data);
  }
}

import { Body, Controller, Inject, Logger, Post, UseGuards } from '@nestjs/common';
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

@Controller({ path: 'auth', version: '1' })
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(@Inject('AUTH_SERVICE') private readonly authClient: ClientProxy) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  async register(@Body() dto: RegisterDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.REGISTER, dto),
    );
    return wrapResponse(data);
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  async login(@Body() dto: LoginDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGIN, dto),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Login RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('refresh')
  async refresh(@Body() dto: RefreshDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.REFRESH, {
          refreshToken: dto.refresh_token,
        }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Refresh RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUser() user: IAuthUser) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGOUT, { userId: user.userId }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Logout RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  async logoutAll(@CurrentUser() user: IAuthUser) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.LOGOUT_ALL, { userId: user.userId }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Logout-all RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.FORGOT_PASSWORD, dto),
    );
    return wrapResponse(data);
  }

  @Post('reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    try {
      const payload = { token: dto.token, newPassword: dto.password };
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.PASSWORD_RESET, payload),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('Reset password RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('mfa/setup')
  @UseGuards(JwtAuthGuard)
  async mfaSetup(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_SETUP, { userId: user.userId }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/verify')
  @UseGuards(JwtAuthGuard)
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
  async mfaDisable(@CurrentUser() user: IAuthUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MFA_DISABLE, { userId: user.userId }),
    );
    return wrapResponse(data);
  }

  @Post('mfa/challenge')
  async mfaChallenge(@Body() dto: MfaChallengeDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_CHALLENGE, dto),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('MFA challenge RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('mfa/send-otp')
  async mfaSendOtp(@Body() dto: MfaSendOtpDto) {
    try {
      const data = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_SEND_OTP, { mfa_token: dto.mfa_token }),
      );
      return wrapResponse(data);
    } catch (err) {
      this.logger.warn('MFA send OTP RPC error', err);
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.statusCode as string) ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Post('invite/accept')
  async inviteAccept(@Body() dto: AcceptInviteDto) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_ACCEPT, dto),
    );
    return wrapResponse(data);
  }
}

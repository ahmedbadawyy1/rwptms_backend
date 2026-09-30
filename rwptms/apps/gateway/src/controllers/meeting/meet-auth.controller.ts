import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import type { IAuthUser } from '@rwptms/shared';
import type { IMeetAuthUser } from '../../auth/meet-jwt.strategy';
import { MeetJwtAuthGuard } from '../../auth/meet-jwt-auth.guard';
import * as jwt from 'jsonwebtoken';

class MeetLocalLoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

class MeetExchangeDto {
  /** Optional — uses Authorization header when omitted. */
  workspaceAccessToken?: string;
}

class MeetOidcDto {
  @IsIn(['GOOGLE', 'MICROSOFT'])
  provider!: 'GOOGLE' | 'MICROSOFT';

  @IsString()
  @MinLength(1)
  idToken!: string;

  /** When true (default), create or load TaskioIdentity and return Meet JWT. */
  @IsOptional()
  @IsBoolean()
  createAccount?: boolean;
}

@ApiTags('Taskio Meet — Auth')
@Controller({ path: 'meet/auth', version: '1' })
export class MeetAuthController {
  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private async issueMeetSession(
    workspaceUserId: string,
    profile?: {
      email?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
  ) {
    const identity = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_ENSURE_LOCAL_IDENTITY, {
        workspaceUserId,
        email: profile?.email,
        displayName: profile?.displayName,
        avatarUrl: profile?.avatarUrl,
      }),
    );
    const tokens = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MEET_ISSUE_TOKEN, {
        taskioIdentityId: identity.id,
      }),
    );
    return { identity, ...tokens };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Taskio email/password → Meet session' })
  async localLogin(
    @Body() body: MeetLocalLoginDto,
    @Req() req: { requestId?: string; ip?: string; headers?: Record<string, string | string[]> },
  ) {
    const login = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.LOGIN, {
        email: body.email,
        password: body.password,
        ipAddress: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
    );
    if (login.status === 'mfa_required' || login.status === 'org_selection_required') {
      return wrapResponse(login, undefined, this.reqId(req));
    }
    const userId = (jwt.decode(login.accessToken as string) as { sub?: string })
      ?.sub;
    if (!userId) {
      throw new Error('Login did not return a workspace user id');
    }
    let profile: {
      email?: string;
      firstName?: string;
      lastName?: string;
      displayName?: string;
      avatarUrl?: string;
    } = {};
    try {
      profile = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ME, { userId }),
      );
    } catch {
      profile = { email: body.email };
    }
    const displayName =
      [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() ||
      profile.displayName ||
      body.email;
    const session = await this.issueMeetSession(userId, {
      email: profile.email ?? body.email,
      displayName,
      avatarUrl: profile.avatarUrl ?? null,
    });
    return wrapResponse(
      {
        ...session,
        workspace: {
          accessToken: login.accessToken,
          refreshToken: login.refreshToken,
          expiresIn: login.expiresIn,
        },
      },
      undefined,
      this.reqId(req),
    );
  }

  @Post('exchange')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Workspace JWT → Meet session (LOCAL identity)' })
  async exchange(
    @Req() req: { user: IAuthUser; requestId?: string },
  ) {
    const userId = req.user.userId;
    let profile: Record<string, string | null | undefined> = {};
    try {
      profile = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ME, { userId }),
      );
    } catch {
      profile = {};
    }
    const displayName =
      [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() ||
      null;
    const session = await this.issueMeetSession(userId, {
      email: profile.email ?? null,
      displayName,
      avatarUrl: profile.avatarUrl ?? null,
    });
    return wrapResponse(session, undefined, this.reqId(req));
  }

  @Post('oidc')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Google or Microsoft id_token → Meet session or join-only profile',
  })
  async oidc(
    @Body() body: MeetOidcDto,
    @Req() req: { requestId?: string },
  ) {
    const verified = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MEET_VERIFY_OIDC, {
        provider: body.provider,
        idToken: body.idToken,
      }),
    );
    const createAccount = body.createAccount !== false;
    if (!createAccount) {
      return wrapResponse(
        {
          mode: 'join_only',
          provider: verified.provider,
          providerSubject: verified.providerSubject,
          email: verified.email,
          displayName: verified.displayName,
          avatarUrl: verified.avatarUrl,
        },
        undefined,
        this.reqId(req),
      );
    }
    const identity = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_UPSERT_OIDC_IDENTITY, {
        provider: verified.provider,
        providerSubject: verified.providerSubject,
        email: verified.email,
        displayName: verified.displayName,
        avatarUrl: verified.avatarUrl,
      }),
    );
    const tokens = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.MEET_ISSUE_TOKEN, {
        taskioIdentityId: identity.id,
      }),
    );
    return wrapResponse(
      { identity, ...tokens, mode: 'taskio_account' },
      undefined,
      this.reqId(req),
    );
  }

  @Get('me')
  @UseGuards(MeetJwtAuthGuard)
  @ApiOperation({ summary: 'Current Taskio Meet identity' })
  async me(@Req() req: { user: IMeetAuthUser; requestId?: string }) {
    const identity = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.MEET_GET_IDENTITY, {
        taskioIdentityId: req.user.taskioIdentityId,
      }),
    );
    return wrapResponse(identity, undefined, this.reqId(req));
  }
}

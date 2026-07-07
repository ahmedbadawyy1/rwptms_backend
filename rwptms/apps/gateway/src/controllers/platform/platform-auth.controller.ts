import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS, CurrentPlatformUser } from '@rwptms/shared';
import type { IPlatformRequestUser } from '@rwptms/shared';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';

class PlatformLoginDto {
  @ApiProperty({ example: 'admin@taskio.digital' })
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  password!: string;
}

class PlatformRefreshDto {
  @ApiProperty()
  @IsString()
  refreshToken!: string;
}

@ApiTags('Platform Auth')
@Controller({ path: 'platform/auth', version: '1' })
export class PlatformAuthController {
  constructor(
    @Inject('PLATFORM_SERVICE') private readonly platformClient: ClientProxy,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Platform operator login — issues aud:platform JWT' })
  @ApiBody({ type: PlatformLoginDto })
  @ApiOkResponse({ description: 'Access and refresh tokens.' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials.' })
  async login(
    @Body() body: PlatformLoginDto,
    @Req() req: { ip?: string; headers?: Record<string, string | string[]>; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.AUTH_LOGIN, {
        email: body.email,
        password: body.password,
        ipAddress: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh a platform access token' })
  @ApiBody({ type: PlatformRefreshDto })
  @ApiOkResponse({ description: 'New token pair.' })
  async refresh(
    @Body() body: PlatformRefreshDto,
    @Req() req: { ip?: string; headers?: Record<string, string | string[]>; requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.AUTH_REFRESH, {
        refreshToken: body.refreshToken,
        ipAddress: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(PlatformAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Revoke all platform refresh tokens for the operator' })
  @ApiOkResponse({ description: 'Logged out.' })
  async logout(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.AUTH_LOGOUT, {
        operatorId: operator.operatorId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}

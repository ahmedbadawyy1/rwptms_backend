import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Inject,
  UseGuards,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
  ApiBody,
} from '@nestjs/swagger';
import {
  NATS_PATTERNS,
  CurrentUser,
  AllowsApiKey,
  type IRequestUser,
} from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';

@ApiTags('Integrations')
@Controller({ path: 'integrations', version: '1' })
export class IntegrationsController {
  constructor(@Inject('AUTH_SERVICE') private readonly authClient: ClientProxy) {}

  @Post('api-keys')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create org API key (secret shown once)' })
  async createApiKey(
    @CurrentUser() user: IRequestUser,
    @Body()
    body: { name: string; scopes: string[]; expiresAt?: string },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.API_KEY_CREATE, {
        orgId: user.orgId,
        createdBy: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data);
  }

  @Get('api-keys')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  async listApiKeys(@CurrentUser() user: IRequestUser) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.API_KEY_LIST, {
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data);
  }

  @Delete('api-keys/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  async revokeApiKey(@CurrentUser() user: IRequestUser, @Param('id') id: string) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.API_KEY_REVOKE, {
        orgId: user.orgId,
        keyId: id,
      }),
    );
    return wrapResponse(data);
  }

  @Post('oauth/clients')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Register OAuth2 client (alias of POST /v1/oauth/clients)' })
  async registerOAuthClient(
    @CurrentUser() user: IRequestUser,
    @Body()
    body: { name: string; redirectUris: string[]; scopes?: string[] },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.OAUTH_REGISTER_CLIENT, {
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data);
  }
}

@ApiTags('Integrations')
@Controller({ path: 'oauth', version: '1' })
export class OAuthController {
  constructor(@Inject('AUTH_SERVICE') private readonly authClient: ClientProxy) {}

  @Post('clients')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Register OAuth2 client (client_id + secret shown once)' })
  async registerClient(
    @CurrentUser() user: IRequestUser,
    @Body()
    body: { name: string; redirectUris: string[]; scopes?: string[] },
  ) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.OAUTH_REGISTER_CLIENT, {
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data);
  }

  @Get('authorize')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'OAuth2 authorization code + PKCE (S256)' })
  async authorize(
    @CurrentUser() user: IRequestUser,
    @Query('client_id') clientId: string,
    @Query('redirect_uri') redirectUri: string,
    @Query('code_challenge') codeChallenge: string,
    @Query('code_challenge_method') codeChallengeMethod?: string,
    @Query('scope') scope?: string,
    @Query('response_type') responseType?: string,
  ) {
    if (responseType && responseType !== 'code') {
      throw new BadRequestException('Only response_type=code is supported');
    }
    if (!clientId?.trim() || !redirectUri?.trim() || !codeChallenge?.trim()) {
      throw new BadRequestException(
        'client_id, redirect_uri, and code_challenge are required',
      );
    }
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.OAUTH_AUTHORIZE, {
        userId: user.userId,
        orgId: user.orgId,
        clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod: codeChallengeMethod ?? 'S256',
        scopes: scope?.split(' ').filter(Boolean),
      }),
    );
    return wrapResponse(data);
  }

  @Post('token')
  @ApiOperation({ summary: 'OAuth2 token exchange (authorization_code + PKCE)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'grant_type',
        'code',
        'client_id',
        'redirect_uri',
        'code_verifier',
      ],
      properties: {
        grant_type: { type: 'string', enum: ['authorization_code'] },
        code: { type: 'string' },
        client_id: { type: 'string' },
        redirect_uri: { type: 'string' },
        code_verifier: { type: 'string' },
      },
    },
  })
  async token(
    @Body()
    body: {
      grant_type: string;
      code: string;
      client_id: string;
      redirect_uri: string;
      code_verifier: string;
    },
  ) {
    if (body.grant_type !== 'authorization_code') {
      throw new BadRequestException('Unsupported grant_type');
    }
    const data = (await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.OAUTH_TOKEN, {
        grantType: body.grant_type,
        code: body.code,
        clientId: body.client_id,
        redirectUri: body.redirect_uri,
        codeVerifier: body.code_verifier,
      }),
    )) as {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      scope?: string;
    };
    return {
      access_token: data.accessToken,
      token_type: 'Bearer',
      expires_in: data.expiresIn,
      refresh_token: data.refreshToken,
      ...(data.scope ? { scope: data.scope } : {}),
    };
  }
}

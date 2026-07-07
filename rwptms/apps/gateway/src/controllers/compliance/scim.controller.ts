import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Put,
  Patch,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('SCIM')
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'scim/v2', version: '1' })
export class ScimController {
  constructor(@Inject('AUTH_SERVICE') private readonly authClient: ClientProxy) {}

  private async resolveOrg(authHeader?: string): Promise<string> {
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      throw new UnauthorizedException('SCIM bearer token required');
    }
    const ctx = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_VALIDATE_TOKEN, { token }),
    ).catch(() => null);
    if (!ctx?.orgId) {
      throw new UnauthorizedException('Invalid SCIM token');
    }
    return ctx.orgId as string;
  }

  @Get('Users')
  @ApiOperation({ summary: 'SCIM 2.0 — list users' })
  async listUsers(
    @Headers('authorization') authHeader: string,
    @Query('startIndex') startIndex = '1',
    @Query('count') count = '100',
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_LIST_USERS, {
        orgId,
        startIndex: Number(startIndex) || 1,
        count: Number(count) || 100,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('Users')
  @ApiOperation({ summary: 'SCIM 2.0 — create user' })
  async createUser(
    @Headers('authorization') authHeader: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_USER, {
        orgId,
        scimUser: body,
        mode: 'create',
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Put('Users/:id')
  @ApiOperation({ summary: 'SCIM 2.0 — update user' })
  async updateUser(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_USER, {
        orgId,
        scimUser: { ...body, id },
        mode: 'update',
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('Groups')
  @ApiOperation({ summary: 'SCIM 2.0 — list groups' })
  async listGroups(
    @Headers('authorization') authHeader: string,
    @Query('startIndex') startIndex = '1',
    @Query('count') count = '100',
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_LIST_GROUPS, {
        orgId,
        startIndex: Number(startIndex) || 1,
        count: Number(count) || 100,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('Groups')
  @ApiOperation({ summary: 'SCIM 2.0 — create group' })
  async createGroup(
    @Headers('authorization') authHeader: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_GROUP, {
        orgId,
        scimGroup: body,
        mode: 'create',
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Put('Groups/:id')
  @ApiOperation({ summary: 'SCIM 2.0 — replace group' })
  async replaceGroup(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_UPSERT_GROUP, {
        orgId,
        scimGroup: { ...body, id },
        mode: 'update',
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('Groups/:id')
  @ApiOperation({ summary: 'SCIM 2.0 — patch group members' })
  async patchGroup(
    @Headers('authorization') authHeader: string,
    @Param('id') id: string,
    @Body() body: { Operations?: Array<{ op: string; path?: string; value?: unknown }> },
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.resolveOrg(authHeader);
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.SCIM_PATCH_GROUP, {
        orgId,
        groupId: id,
        operations: body.Operations ?? [],
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}

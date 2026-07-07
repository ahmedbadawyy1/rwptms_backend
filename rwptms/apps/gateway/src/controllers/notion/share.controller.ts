import {
  Body,
  Controller,
  Delete,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '@nestjs/config';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import { NotionOrgResolver } from './notion-org.resolver';
import {
  CreateNotionShareDto,
  UpdateNotionShareDto,
  NotionShareResponseDto,
  NotionActionResponseDto,
} from './dto';

@ApiTags('Notion — Share')
@ApiBearerAuth('access-token')
@ApiExtraModels(NotionShareResponseDto, NotionActionResponseDto)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notion/pages', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.WORKSPACE_NOTION)
export class NotionShareController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    private readonly orgResolver: NotionOrgResolver,
    private readonly config: ConfigService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private buildShareUrl(shareToken: string) {
    const base =
      this.config.get<string>('PUBLIC_APP_URL') ?? 'http://localhost:5173';
    return `${base.replace(/\/$/, '')}/shared/notion/${shareToken}`;
  }

  @Post(':id/share')
  @ApiOperation({
    summary: 'Create or rotate public share link',
    description:
      'Generates an unguessable token. Anyone with the link can view the page (read-only, no login). ' +
      'Owner only.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 201, type: NotionShareResponseDto })
  async create(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() body: CreateNotionShareDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = (await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.SHARE_CREATE, {
        userId: user.userId,
        orgId,
        pageId,
        expiresAt: body.expiresAt,
      }),
    )) as { shareToken: string; isEnabled: boolean; expiresAt: string | null };
    return wrapResponse(
      { ...data, shareUrl: this.buildShareUrl(data.shareToken) },
      undefined,
      this.reqId(req),
    );
  }

  @Patch(':id/share')
  @ApiOperation({
    summary: 'Update share link settings',
    description: 'Enable/disable public access or set expiry.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionShareResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() patch: UpdateNotionShareDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = (await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.SHARE_UPDATE, {
        userId: user.userId,
        orgId,
        pageId,
        patch,
      }),
    )) as { shareToken: string; isEnabled: boolean; expiresAt: string | null };
    return wrapResponse(
      { ...data, shareUrl: this.buildShareUrl(data.shareToken) },
      undefined,
      this.reqId(req),
    );
  }

  @Delete(':id/share')
  @ApiOperation({ summary: 'Revoke public share link' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async revoke(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.SHARE_REVOKE, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

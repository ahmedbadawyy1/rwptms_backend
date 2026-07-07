import {
  Body,
  Controller,
  Delete,
  Get,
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
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import { NotionOrgResolver } from './notion-org.resolver';
import {
  InviteNotionCollaboratorDto,
  UpdateNotionCollaboratorDto,
  NotionCollaboratorListResponseDto,
  NotionCollaboratorResponseDto,
  NotionActionResponseDto,
} from './dto';

@ApiTags('Notion — Collaborators')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  NotionCollaboratorListResponseDto,
  NotionCollaboratorResponseDto,
  NotionActionResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notion/pages', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.WORKSPACE_NOTION)
export class NotionCollaboratorController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    private readonly orgResolver: NotionOrgResolver,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get(':id/collaborators')
  @ApiOperation({ summary: 'List page collaborators' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionCollaboratorListResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COLLABORATOR_LIST, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/collaborators')
  @ApiOperation({
    summary: 'Invite collaborator by email',
    description:
      'Resolves email to an active org member, grants access, and sends email + in-app notification.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 201, type: NotionCollaboratorResponseDto })
  async invite(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() body: InviteNotionCollaboratorDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COLLABORATOR_INVITE, {
        userId: user.userId,
        orgId,
        pageId,
        email: body.email,
        permission: body.permission,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/collaborators/:userId')
  @ApiOperation({ summary: 'Update collaborator permission' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'userId', example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  @ApiResponse({ status: 200, type: NotionCollaboratorResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Param('userId', ParseUUIDPipe) collaboratorUserId: string,
    @Body() body: UpdateNotionCollaboratorDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COLLABORATOR_UPDATE, {
        userId: user.userId,
        orgId,
        pageId,
        collaboratorUserId,
        permission: body.permission,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/collaborators/:userId')
  @ApiOperation({ summary: 'Remove collaborator' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'userId', example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async remove(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Param('userId', ParseUUIDPipe) collaboratorUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COLLABORATOR_REMOVE, {
        userId: user.userId,
        orgId,
        pageId,
        collaboratorUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

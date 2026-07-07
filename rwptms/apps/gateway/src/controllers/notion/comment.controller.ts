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
  CreateNotionCommentDto,
  UpdateNotionCommentDto,
  NotionCommentListResponseDto,
  NotionCommentResponseDto,
  NotionActionResponseDto,
} from './dto';

@ApiTags('Notion — Comments')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  NotionCommentListResponseDto,
  NotionCommentResponseDto,
  NotionActionResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notion/pages', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.WORKSPACE_NOTION)
export class NotionCommentController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    private readonly orgResolver: NotionOrgResolver,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get(':id/comments')
  @ApiOperation({
    summary: 'List threaded comments',
    description: 'Returns a tree of comments with nested replies.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionCommentListResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COMMENT_LIST, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/comments')
  @ApiOperation({
    summary: 'Add comment',
    description: 'Requires owner or collaborator with `comment` or `edit` permission.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 201, type: NotionCommentResponseDto })
  async create(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() body: CreateNotionCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COMMENT_CREATE, {
        userId: user.userId,
        orgId,
        pageId,
        body: body.body,
        parentCommentId: body.parentCommentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/comments/:commentId')
  @ApiOperation({
    summary: 'Edit comment',
    description: 'Author may edit own comment; page owner may moderate any comment.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'commentId', example: 'f1e2d3c4-b5a6-7890-fedc-ba0987654321' })
  @ApiResponse({ status: 200, type: NotionCommentResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() body: UpdateNotionCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COMMENT_UPDATE, {
        userId: user.userId,
        orgId,
        pageId,
        commentId,
        body: body.body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({ summary: 'Delete comment (soft delete)' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'commentId', example: 'f1e2d3c4-b5a6-7890-fedc-ba0987654321' })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async remove(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.COMMENT_DELETE, {
        userId: user.userId,
        orgId,
        pageId,
        commentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

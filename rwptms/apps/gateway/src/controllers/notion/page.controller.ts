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
  Query,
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
  ApiQuery,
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
  CreateNotionPageDto,
  ListNotionPagesQueryDto,
  ReorderNotionPagesDto,
  UpdateNotionPageDto,
  NotionPageListResponseDto,
  NotionPageSummaryResponseDto,
  NotionPageDetailResponseDto,
  NotionKanbanResponseDto,
  NotionActionResponseDto,
} from './dto';

@ApiTags('Notion — Pages')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  NotionPageListResponseDto,
  NotionPageSummaryResponseDto,
  NotionPageDetailResponseDto,
  NotionKanbanResponseDto,
  NotionActionResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notion/pages', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.WORKSPACE_NOTION)
export class NotionPageController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    private readonly orgResolver: NotionOrgResolver,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({
    summary: 'List workspace pages',
    description:
      'Returns pages owned by the caller or shared via collaboration. ' +
      'Use `parentId=null` for root-level sidebar items.',
  })
  @ApiQuery({ name: 'parentId', required: false, example: 'null' })
  @ApiQuery({ name: 'kind', required: false, example: 'todo_list' })
  @ApiQuery({ name: 'archived', required: false, example: 'false' })
  @ApiResponse({ status: 200, type: NotionPageListResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query() query: ListNotionPagesQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_LIST, {
        userId: user.userId,
        orgId,
        parentId: query.parentId === 'null' ? null : query.parentId,
        kind: query.kind,
        archived:
          query.archived === 'true'
            ? true
            : query.archived === 'false'
              ? false
              : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post()
  @ApiOperation({
    summary: 'Create a page',
    description:
      'Creates a folder, generic page, todo list, note, or doc. ' +
      'Todo lists auto-receive default Kanban columns in metadata.',
  })
  @ApiResponse({ status: 201, type: NotionPageSummaryResponseDto })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreateNotionPageDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_CREATE, {
        userId: user.userId,
        orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('reorder')
  @ApiOperation({
    summary: 'Reorder sidebar pages',
    description: 'Batch update `parentId` and `sortOrder` for multiple pages.',
  })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async reorder(
    @CurrentUser() user: IAuthUser,
    @Body() body: ReorderNotionPagesDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_REORDER, {
        userId: user.userId,
        orgId,
        items: body.items,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/kanban')
  @ApiOperation({
    summary: 'Kanban board view',
    description: 'Groups `todo` blocks by `content.status` column. Only for `todo_list` pages.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionKanbanResponseDto })
  async kanban(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_KANBAN, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get page with block tree',
    description: 'Returns page metadata, nested block tree, child pages, and todo progress.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionPageDetailResponseDto })
  async get(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_GET, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update page metadata',
    description: 'Rename, move, archive, or update Kanban column config. Requires edit permission.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionPageSummaryResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() patch: UpdateNotionPageDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_UPDATE, {
        userId: user.userId,
        orgId,
        pageId,
        patch,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete page',
    description: 'Soft-deletes the page. Owner only.',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async remove(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_DELETE, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

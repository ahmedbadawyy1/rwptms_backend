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
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { Response } from 'express';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import { NotionOrgResolver } from './notion-org.resolver';
import { NotionImageStorageService } from './notion-image-storage.service';
import {
  BatchSaveNotionBlocksDto,
  CreateNotionBlockDto,
  UpdateNotionBlockDto,
  NotionBlockTreeResponseDto,
  NotionBlockResponseDto,
  NotionImageUploadResponseDto,
  NotionActionResponseDto,
} from './dto';

@ApiTags('Notion — Blocks')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  NotionBlockTreeResponseDto,
  NotionBlockResponseDto,
  NotionImageUploadResponseDto,
  NotionActionResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'notion/pages', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.WORKSPACE_NOTION)
export class NotionBlockController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    private readonly orgResolver: NotionOrgResolver,
    private readonly imageStorage: NotionImageStorageService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Put(':id/blocks')
  @ApiOperation({
    summary: 'Batch save blocks',
    description:
      'Primary editor save endpoint. Upsert, delete, and reorder blocks in one request. ' +
      'Supports text, todo, checklist, and rich blocks (image, table, callout, toggle).',
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 200, type: NotionBlockTreeResponseDto })
  async batchSave(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() input: BatchSaveNotionBlocksDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.BLOCK_BATCH_SAVE, {
        userId: user.userId,
        orgId,
        pageId,
        input,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/blocks')
  @ApiOperation({ summary: 'Create a single block' })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 201, type: NotionBlockResponseDto })
  async create(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @Body() data: CreateNotionBlockDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const result = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.BLOCK_CREATE, {
        userId: user.userId,
        orgId,
        pageId,
        data,
      }),
    );
    return wrapResponse(result, undefined, this.reqId(req));
  }

  @Patch(':pageId/blocks/:blockId')
  @ApiOperation({
    summary: 'Update a block',
    description: 'Toggle todo `checked`, move Kanban column via `content.status`, or edit text.',
  })
  @ApiParam({ name: 'pageId', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'blockId', example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01' })
  @ApiResponse({ status: 200, type: NotionBlockResponseDto })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() patch: UpdateNotionBlockDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    const result = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.BLOCK_UPDATE, {
        userId: user.userId,
        orgId,
        pageId,
        blockId,
        patch,
      }),
    );
    return wrapResponse(result, undefined, this.reqId(req));
  }

  @Delete(':pageId/blocks/:blockId')
  @ApiOperation({ summary: 'Delete a block' })
  @ApiParam({ name: 'pageId', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiParam({ name: 'blockId', example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01' })
  @ApiResponse({ status: 200, type: NotionActionResponseDto })
  async remove(
    @CurrentUser() user: IAuthUser,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.BLOCK_DELETE, {
        userId: user.userId,
        orgId,
        pageId,
        blockId,
      }),
    );
    return wrapResponse({ deleted: true }, undefined, this.reqId(req));
  }

  @Post(':id/images')
  @ApiOperation({
    summary: 'Upload image for image block',
    description:
      'Multipart upload to MinIO/S3. Returns `url` to store in an `image` block `content.url`.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'PNG, JPEG, GIF, or WebP' },
      },
    },
  })
  @ApiParam({ name: 'id', example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @ApiResponse({ status: 201, type: NotionImageUploadResponseDto })
  @UseInterceptors(FileInterceptor('file'))
  async uploadImage(
    @CurrentUser() user: IAuthUser,
    @Param('id', ParseUUIDPipe) pageId: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype?: string },
    @Req() req: { requestId?: string },
  ) {
    const orgId = await this.orgResolver.resolveOrgId(user);
    await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_GET, {
        userId: user.userId,
        orgId,
        pageId,
      }),
    );
    const uploaded = await this.imageStorage.upload(
      orgId,
      pageId,
      file.buffer,
      file.originalname,
      file.mimetype,
    );
    return wrapResponse(uploaded, undefined, this.reqId(req));
  }
}

@ApiTags('Notion — Assets')
@Controller({ path: 'notion/assets', version: '1' })
export class NotionAssetController {
  constructor(private readonly imageStorage: NotionImageStorageService) {}

  @Get('*path')
  @ApiOperation({
    summary: 'Serve uploaded notion image',
    description: 'Public asset URL returned by the image upload endpoint. No auth required.',
  })
  @ApiParam({
    name: 'path',
    example: 'uploads/notion-images/org-id/page-id/uuid.png',
    description: 'S3 object key (may include slashes).',
  })
  @ApiProduces('image/png', 'image/jpeg', 'image/gif', 'image/webp')
  @ApiResponse({ status: 200, description: 'Image binary stream' })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  async serve(@Param('path') path: string, @Res() res: Response) {
    const decoded = decodeURIComponent(path);
    if (!decoded.startsWith(NotionImageStorageService.keyPrefix())) {
      return res.status(404).send('Not found');
    }
    const stream = await this.imageStorage.getStream(decoded);
    if (!stream) return res.status(404).send('Not found');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    stream.pipe(res);
  }
}

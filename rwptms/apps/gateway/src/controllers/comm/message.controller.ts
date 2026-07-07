import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadedFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CHAT_ATTACHMENT_PREFIX,
  TaskAttachmentStorageService,
} from '../task/task-attachment-storage.service';
import {
  CommCollectionResponseDto,
  CommSuccessResponseDto,
} from './dto/responses.dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Communication — Messages')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.CORE_CHAT)
export class MessageController {
  constructor(
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
    private readonly attachmentStorage: TaskAttachmentStorageService,
    private readonly config: ConfigService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('channels/:id/messages')
  @ApiOperation({ summary: 'Get messages in a channel (cursor-based pagination)' })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Query() query: { cursor?: string; limit?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_LIST, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        cursor: query.cursor,
        limit: query.limit ? Number(query.limit) : undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('channels/:id/messages')
  @ApiOperation({ summary: 'Send a message to a channel' })
  @ApiResponse({ status: 201, type: CommSuccessResponseDto })
  async send(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { content?: string; parentId?: string; mentions?: string[] } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body || (!body.content?.trim() && !body.parentId?.trim())) {
      throw new BadRequestException(
        'Message body is required. Provide content for a new message or parentId for a reply context.',
      );
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_SEND, {
        userId: user.userId,
        orgId: user.orgId,
        channelId: id,
        ...body,
        content: body.content?.trim(),
        parentId: body.parentId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('channels/:id/messages/upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary', description: 'Any allowed file (image, PDF, Office, markdown, etc.)' },
        parentId: {
          type: 'string',
          format: 'uuid',
          description: 'Optional — root message id if this upload is a thread reply',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary: 'Upload a file and post it as a chat message (multipart)',
    description:
      'Stores the file in object storage and creates a message with a single attachment. Same auth as sending a message.',
  })
  @ApiResponse({ status: 201, type: CommSuccessResponseDto })
  async uploadMessageFile(
    @CurrentUser() user: IAuthUser,
    @Param('id') channelId: string,
    @Body() body: { parentId?: string },
    @UploadedFile()
    file: {
      buffer?: Buffer;
      originalname?: string;
      mimetype?: string;
      size?: number;
    },
    @Req() req: { requestId?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException(
        'File is required. Use multipart/form-data with field name "file".',
      );
    }
    const safeName = (file.originalname || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    const filename = `${uuidv4()}-${safeName}`;
    const storagePath = `${CHAT_ATTACHMENT_PREFIX}${user.orgId}/${channelId}/${filename}`;

    await this.attachmentStorage.upload(
      file.buffer,
      storagePath,
      file.mimetype ?? undefined,
    );

    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_UPLOAD, {
        userId: user.userId,
        orgId: user.orgId,
        channelId,
        fileName: file.originalname || 'file',
        fileSize: file.size,
        fileType: file.mimetype ?? undefined,
        storagePath,
        parentId: body.parentId?.trim() || undefined,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('messages/:messageId/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Download a chat message attachment (member of channel)' })
  @ApiResponse({ status: 200, description: 'File stream' })
  @ApiResponse({ status: 404, description: 'Not found', type: ApiErrorEnvelopeDto })
  async downloadMessageAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('messageId') messageId: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ) {
    const attachment = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_GET_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        messageId,
        attachmentId,
      }),
    );
    const raw = String(attachment.fileName ?? 'download').trim();
    const safeAscii =
      raw
        .replace(/[^\x20-\x7e]/g, '_')
        .replace(/["\\]/g, '_')
        .replace(/^\.+/, '') || 'download';
    res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"`);
    if (attachment.fileType) {
      res.setHeader('Content-Type', attachment.fileType);
    }

    if (TaskAttachmentStorageService.isObjectStoragePath(attachment.storagePath)) {
      const stream = await this.attachmentStorage.getStream(attachment.storagePath);
      if (!stream) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'File not found in storage' },
        });
        return;
      }
      stream.pipe(res);
      return;
    }

    const uploadDir =
      this.config.get<string>('UPLOAD_DIR') ?? join(process.cwd(), 'uploads');
    const absolutePath = join(uploadDir, attachment.storagePath);
    if (!existsSync(absolutePath)) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'File not found on server' },
      });
      return;
    }
    createReadStream(absolutePath).pipe(res);
  }

  @Get('messages/:id/replies')
  @ApiOperation({ summary: 'List replies in a message thread (parent must be top-level)' })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async threadReplies(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_THREAD_REPLIES, {
        userId: user.userId,
        orgId: user.orgId,
        messageId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('messages/search')
  @ApiOperation({ summary: 'Search messages across accessible channels' })
  @ApiResponse({ status: 200, type: CommCollectionResponseDto })
  async search(
    @CurrentUser() user: IAuthUser,
    @Query() query: { q: string; channelId?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_SEARCH, {
        userId: user.userId,
        orgId: user.orgId,
        q: query.q,
        channelId: query.channelId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put('messages/:id')
  @ApiOperation({ summary: 'Edit own message' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async edit(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { content?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.content?.trim()) {
      throw new BadRequestException('content is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_EDIT, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        content: body.content.trim(),
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('messages/:id')
  @ApiOperation({ summary: 'Delete message (own or manager)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async delete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_DELETE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('messages/:id/reactions')
  @ApiOperation({ summary: 'Add or remove emoji reaction' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async react(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { emoji?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.emoji?.trim()) {
      throw new BadRequestException('emoji is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_REACT, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        emoji: body.emoji.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('messages/:id/pin')
  @ApiOperation({ summary: 'Pin message in channel (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async pin(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { channelId?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.channelId?.trim()) {
      throw new BadRequestException('channelId is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_PIN, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        channelId: body.channelId.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('messages/:id/pin')
  @ApiOperation({ summary: 'Unpin message in channel (manager+)' })
  @ApiResponse({ status: 200, type: CommSuccessResponseDto })
  async unpin(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { channelId?: string } = {},
    @Req() req: { requestId?: string },
  ) {
    if (!body?.channelId?.trim()) {
      throw new BadRequestException('channelId is required');
    }
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.MESSAGE_UNPIN, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        channelId: body.channelId.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

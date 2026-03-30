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
  Patch,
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
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { TaskAttachmentStorageService } from './task-attachment-storage.service';
import { NATS_PATTERNS } from '@rwptms/shared';
import type { IPaginationMeta } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CreateTaskDto,
  UpdateTaskDto,
  ChangeStatusDto,
  ReorderTaskDto,
  CreateCommentDto,
  AddDependencyDto,
} from './dto';

@ApiTags('Tasks')
@ApiBearerAuth('access-token')
@Controller({ path: 'tasks', version: '1' })
@UseGuards(JwtAuthGuard)
export class TaskController {
  constructor(
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    private readonly config: ConfigService,
    private readonly attachmentStorage: TaskAttachmentStorageService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({
    summary: 'List tasks (filter: project, assignee, status, priority)',
  })
  @ApiResponse({ status: 200, description: 'Paginated task list' })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query('projectId') projectId: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        projectId,
        assigneeId,
        status,
        priority,
        page: page != null ? Number(page) : undefined,
        limit: limit != null ? Number(limit) : undefined,
      }),
    );
    const result = data as {
      data: unknown[];
      meta: { total: number; page: number; limit: number; totalPages: number };
    };
    const meta: IPaginationMeta | undefined = result.meta
      ? {
          ...result.meta,
          hasNext: result.meta.page < result.meta.totalPages,
          hasPrev: result.meta.page > 1,
        }
      : undefined;
    return wrapResponse(result.data, meta, req ? this.reqId(req) : undefined);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create task' })
  @ApiResponse({ status: 201, description: 'Created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.CREATE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * Sub-path PATCH routes must be declared before `@Get(':id')` / `@Patch(':id')`
   * so Express/Nest does not treat `reorder` as part of a greedy `:id` match.
   * Use one `@Patch()` per handler — duplicate decorators on one method can fail to register all paths.
   */
  @Patch(':id/status')
  @ApiOperation({ summary: 'Change task status' })
  @ApiResponse({ status: 200, description: 'Status updated' })
  async changeStatus(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ChangeStatusDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.CHANGE_STATUS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/reorder')
  @ApiOperation({ summary: 'Reorder task within/between columns' })
  @ApiResponse({ status: 200, description: 'Reordered' })
  async reorder(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.reorderTask(user, id, dto, req);
  }

  @Patch(':id/position')
  @ApiOperation({ summary: 'Reorder task (alias of /reorder)' })
  @ApiResponse({ status: 200, description: 'Reordered' })
  async reorderByPosition(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.reorderTask(user, id, dto, req);
  }

  private async reorderTask(
    user: IAuthUser,
    id: string,
    dto: ReorderTaskDto,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.REORDER, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * More specific than `@Patch(':id')` — use if PATCH /v1/tasks/:uuid returns 404 (proxy/client quirk).
   */
  @Patch(':id/update')
  @ApiOperation({
    summary: 'Update task fields (PATCH alias path)',
    description: 'Same body as PATCH /v1/tasks/:id.',
  })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updatePatchSuffix(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  @Put(':id/update')
  @ApiOperation({ summary: 'Update task fields (PUT alias path)' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updatePutSuffix(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  /**
   * Do not combine `@Put` + `@Patch` on one method — some Nest versions only bind one verb.
   */
  @Patch(':id')
  @ApiOperation({ summary: 'Update task fields (PATCH)' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updatePatch(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update task fields (PUT)' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updatePut(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    return this.applyTaskUpdate(user, id, dto, req);
  }

  private async applyTaskUpdate(
    user: IAuthUser,
    id: string,
    dto: UpdateTaskDto,
    req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get task by ID' })
  @ApiResponse({ status: 200, description: 'Task details' })
  @ApiResponse({ status: 404, description: 'Not found' })
  async getById(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_BY_ID, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Archive task (Manager)' })
  @ApiResponse({ status: 200, description: 'Archived' })
  async archiveDelete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/archive')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Archive task (Manager) — alias POST' })
  @ApiResponse({ status: 200, description: 'Archived' })
  async archive(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ARCHIVE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add comment' })
  @ApiResponse({ status: 201, description: 'Created' })
  async addComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: CreateCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put(':id/comments/:commentId')
  @Patch(':id/comments/:commentId')
  @ApiOperation({ summary: 'Edit own comment' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updateComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Body() dto: CreateCommentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPDATE_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        commentId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({ summary: 'Delete comment' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  async deleteComment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_COMMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        commentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/attachments')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'File to upload',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'Upload file attachment (multipart)' })
  @ApiResponse({ status: 201, description: 'Created' })
  async uploadAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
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
        'File is required. Use multipart/form-data with key "file".',
      );
    }
    const safeName = (file.originalname || 'file').replace(
      /[^a-zA-Z0-9._-]/g,
      '_',
    );
    const filename = `${uuidv4()}-${safeName}`;
    const storagePath = `uploads/task-attachments/${id}/${filename}`;

    await this.attachmentStorage.upload(
      file.buffer,
      storagePath,
      file.mimetype ?? undefined,
    );

    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPLOAD_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        fileName: file.originalname || 'file',
        fileSize: file.size,
        fileType: file.mimetype ?? null,
        storagePath,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/attachments/:attachId/download')
  @ApiOperation({ summary: 'Download attachment file' })
  @ApiResponse({ status: 200, description: 'File stream' })
  @ApiResponse({ status: 404, description: 'Not found' })
  async downloadAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('attachId') attachId: string,
    @Res() res: Response,
  ) {
    const attachment = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        attachId,
      }),
    );
    const raw = String(attachment.fileName ?? 'download').trim();
    const safeAscii =
      raw
        .replace(/[^\x20-\x7e]/g, '_')
        .replace(/["\\]/g, '_')
        .replace(/^\.+/, '') || 'download';
    res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"`);

    if (TaskAttachmentStorageService.isMinioPath(attachment.storagePath)) {
      const stream = await this.attachmentStorage.getStream(
        attachment.storagePath,
      );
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

  @Delete(':id/attachments/:attachId')
  @ApiOperation({ summary: 'Remove attachment' })
  @ApiResponse({ status: 200, description: 'Removed' })
  async deleteAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('attachId') attachId: string,
    @Req() req: { requestId?: string },
  ) {
    const attachment = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        attachId,
      }),
    );
    if (
      attachment?.storagePath &&
      TaskAttachmentStorageService.isMinioPath(attachment.storagePath)
    ) {
      await this.attachmentStorage.delete(attachment.storagePath);
    }
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        taskId: id,
        attachId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Get task history' })
  @ApiResponse({ status: 200, description: 'History entries' })
  async getHistory(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.GET_HISTORY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/dependencies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add dependency' })
  @ApiResponse({ status: 201, description: 'Created' })
  async addDependency(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: AddDependencyDto,
    @Req() req: { requestId?: string },
  ) {
    const dependsOnId = dto.dependsOnId ?? dto.dependsOnTaskId;
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_DEPENDENCY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        dependsOnId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id/dependencies/:depId')
  @ApiOperation({ summary: 'Remove dependency' })
  @ApiResponse({ status: 200, description: 'Removed' })
  async deleteDependency(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Param('depId') depId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.DELETE_DEPENDENCY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        taskId: id,
        depId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

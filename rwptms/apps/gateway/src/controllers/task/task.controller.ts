import {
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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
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

@ApiTags('tasks')
@Controller({ path: 'tasks', version: '1' })
@UseGuards(JwtAuthGuard)
export class TaskController {
  constructor(
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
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
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update task' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPDATE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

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
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/reorder')
  @ApiOperation({ summary: 'Reorder task' })
  @ApiResponse({ status: 200, description: 'Reordered' })
  async reorder(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReorderTaskDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.REORDER, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive task' })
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
        taskId: id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id/comments/:commentId')
  @ApiOperation({ summary: 'Update comment' })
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
        taskId: id,
        commentId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post(':id/attachments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upload attachment' })
  @ApiResponse({ status: 201, description: 'Created' })
  async uploadAttachment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { url?: string; filename?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.UPLOAD_ATTACHMENT, {
        userId: user.userId,
        orgId: user.orgId,
        taskId: id,
        ...body,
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
    const data = await firstValueFrom(
      this.taskClient.send(NATS_PATTERNS.TASK.ADD_DEPENDENCY, {
        userId: user.userId,
        orgId: user.orgId,
        taskId: id,
        ...dto,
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
        taskId: id,
        depId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

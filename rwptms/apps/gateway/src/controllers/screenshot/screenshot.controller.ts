import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';

@ApiTags('screenshots')
@Controller({ path: 'screenshots', version: '1' })
@UseGuards(JwtAuthGuard)
export class ScreenshotController {
  constructor(
    @Inject('SCREENSHOT_SERVICE') private readonly screenshotClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('screenshot'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        screenshot: { type: 'string', format: 'binary' },
        capturedAt: { type: 'string', format: 'date-time' },
        windowTitle: { type: 'string' },
      },
    },
  })
  @ApiOperation({ summary: 'Upload screenshot' })
  @ApiResponse({ status: 200, description: 'Uploaded' })
  async upload(
    @CurrentUser() user: IAuthUser,
    @UploadedFile() file: { buffer?: Buffer; originalname?: string; mimetype?: string },
    @Body() body: { capturedAt?: string; windowTitle?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.UPLOAD, {
        userId: user.userId,
        orgId: user.orgId,
        file: file ? { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype } : undefined,
        capturedAt: body?.capturedAt,
        windowTitle: body?.windowTitle,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get()
  @ApiOperation({ summary: 'List screenshots' })
  @ApiResponse({ status: 200, description: 'Paginated list' })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number; userId?: string; startDate?: string; endDate?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/thumbnail')
  @ApiOperation({ summary: 'Get thumbnail URL' })
  @ApiResponse({ status: 200, description: 'Thumbnail signed URL' })
  async thumbnail(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.THUMBNAIL, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get screenshot' })
  @ApiResponse({ status: 200, description: 'Screenshot metadata or URL' })
  @ApiResponse({ status: 404, description: 'Not found' })
  async get(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.GET, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete screenshot' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  async delete(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.DELETE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

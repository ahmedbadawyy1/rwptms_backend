import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { SkipThrottle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import {
  getScreenshotSigningKey,
  NATS_PATTERNS,
  UserRole,
  RequiresFeature,
  EntitlementGuard,
  FeatureKey,
  AuditAction,
} from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ScreenshotUploadService } from './screenshot-upload.service';
import {
  ScreenshotCollectionResponseDto,
  ScreenshotPaginatedResponseDto,
  ScreenshotSuccessResponseDto,
} from './dto/responses.dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Screenshots')
@ApiBearerAuth('access-token')
@ApiOkResponse({ type: ScreenshotSuccessResponseDto })
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'screenshots', version: '1' })
export class ScreenshotController {
  private signingKey: string;

  constructor(
    @Inject('SCREENSHOT_SERVICE')
    private readonly screenshotClient: ClientProxy,
    private readonly uploadService: ScreenshotUploadService,
    private readonly config: ConfigService,
  ) {
    this.signingKey = getScreenshotSigningKey(this.config);
  }

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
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
        checksum: { type: 'string' },
      },
    },
  })
  @ApiOperation({ summary: 'Upload screenshot' })
  @ApiResponse({ status: 200, description: 'Uploaded', type: ScreenshotSuccessResponseDto })
  async upload(
    @CurrentUser() user: IAuthUser,
    @UploadedFile()
    file: { buffer?: Buffer; originalname?: string; mimetype?: string },
    @Body()
    body: { capturedAt?: string; windowTitle?: string; checksum?: string },
    @Req() req: { requestId?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException({
        code: 'MISSING_FILE',
        message: 'No file uploaded',
      });
    }
    const data = await this.uploadService.upload(
      file.buffer,
      user.userId,
      user.orgId,
      {
        capturedAt: body?.capturedAt,
        windowTitle: body?.windowTitle,
        checksum: body?.checksum,
      },
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get()
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
  @SkipThrottle()
  @ApiOperation({ summary: 'List screenshots' })
  @ApiResponse({ status: 200, description: 'Paginated list', type: ScreenshotPaginatedResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      page?: number;
      limit?: number;
      userId?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    // Normalize role: JWT may not match enum identity; screenshot-svc also keys off these strings.
    const privilegedRoles = [
      UserRole.MANAGER,
      UserRole.ORG_ADMIN,
    ].map((r) => String(r).toLowerCase());
    const canViewAllInOrg = privilegedRoles.includes(
      String(user.role ?? '').toLowerCase(),
    );
    const requestedUserId = query.userId?.trim();
    if (
      !canViewAllInOrg &&
      requestedUserId &&
      requestedUserId !== user.userId
    ) {
      throw new ForbiddenException({
        code: 'SCREENSHOTS_SCOPE',
        message: 'You can only list your own screenshots.',
      });
    }
    const filterUserId = canViewAllInOrg
      ? requestedUserId || undefined
      : user.userId;

    const data = await firstValueFrom(
      this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.LIST, {
        orgId: user.orgId,
        requesterUserId: user.userId,
        requesterRole: user.role,
        filterUserId,
        page: query.page,
        limit: query.limit,
        startDate: query.startDate,
        endDate: query.endDate,
        status: query.status,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('serve')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Serve screenshot/thumbnail by signed query params',
  })
  @ApiResponse({ status: 200, description: 'Binary image/webp stream' })
  async serve(
    @Query('path') path: string | undefined,
    @Query('sig') sig: string | undefined,
    @Query('exp') expRaw: string | undefined,
    @Query('uid') uid: string | undefined,
    @Res() res: Response,
  ) {
    if (!path || !sig || !expRaw || !uid) {
      return res.status(400).json({
        code: 'BAD_REQUEST',
        message: 'Missing signed URL query params.',
      });
    }
    const exp = Number(expRaw);
    if (!Number.isFinite(exp)) {
      return res
        .status(400)
        .json({ code: 'BAD_REQUEST', message: 'Invalid exp.' });
    }
    if (Date.now() > exp) {
      return res
        .status(401)
        .json({ code: 'UNAUTHORIZED', message: 'Signed URL expired.' });
    }
    if (!path.startsWith('screenshots/')) {
      return res
        .status(400)
        .json({ code: 'BAD_REQUEST', message: 'Invalid path.' });
    }

    const payload = JSON.stringify({ path, userId: uid, exp });
    const expected = createHmac('sha256', this.signingKey)
      .update(payload)
      .digest('hex');
    try {
      const ok = timingSafeEqual(
        Buffer.from(expected, 'hex'),
        Buffer.from(sig, 'hex'),
      );
      if (!ok) {
        return res
          .status(401)
          .json({ code: 'UNAUTHORIZED', message: 'Invalid signature.' });
      }
    } catch {
      return res
        .status(401)
        .json({ code: 'UNAUTHORIZED', message: 'Invalid signature.' });
    }

    const object = await this.uploadService.getObject(path);
    if (!object.body) {
      return res
        .status(404)
        .json({ code: 'NOT_FOUND', message: 'File not found on server' });
    }
    // Helmet sets CORP same-origin by default; allow portal origin to embed image resources.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('Content-Type', object.contentType ?? 'image/webp');
    object.body.pipe(res);
  }

  @Post('reconcile-minio')
  @UseGuards(JwtAuthGuard, RolesGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({
    summary:
      'Backfill PostgreSQL from MinIO (orphan objects). List API only returns DB rows; run this if files exist in storage without metadata.',
  })
  @ApiResponse({
    status: 200,
    description: 'Counts: inserted, skippedExisting, etc.',
    type: ScreenshotSuccessResponseDto,
  })
  async reconcileMinio(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    if (!user.orgId?.trim()) {
      throw new BadRequestException({
        code: 'NO_ORG',
        message: 'Organization context required.',
      });
    }
    const data = await firstValueFrom(
      this.screenshotClient.send(
        NATS_PATTERNS.SCREENSHOT.RECONCILE_FROM_STORAGE,
        {
          orgId: user.orgId,
          requesterUserId: user.userId,
        },
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id/thumbnail')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
  @SkipThrottle()
  @ApiOperation({ summary: 'Get thumbnail URL' })
  @ApiResponse({ status: 200, description: 'Thumbnail signed URL', type: ScreenshotSuccessResponseDto })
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
        role: user.role,
        requesterUserId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
  @AuditAction('screenshot.viewed', 'screenshot')
  @SkipThrottle()
  @ApiOperation({ summary: 'Get screenshot' })
  @ApiResponse({ status: 200, description: 'Screenshot metadata or URL', type: ScreenshotSuccessResponseDto })
  @ApiResponse({ status: 404, description: 'Not found', type: ApiErrorEnvelopeDto })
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
        role: user.role,
        requesterUserId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.MONITOR_SCREENSHOTS)
  @ApiOperation({ summary: 'Delete screenshot' })
  @ApiResponse({ status: 200, description: 'Deleted', type: ScreenshotSuccessResponseDto })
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
        role: user.role,
        requesterUserId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

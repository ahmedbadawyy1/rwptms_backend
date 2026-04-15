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
  Query,
  Req,
  Res,
  ParseUUIDPipe,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import type { Response } from 'express';
import sharp from 'sharp';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PaginationDto, type IPaginationMeta } from '@rwptms/shared';
import {
  UpdateMeDto,
  ChangePasswordDto,
  InviteUserDto,
  InviteBulkDto,
  UpdateUserDto,
  CreateTeamDto,
  UpdateTeamDto,
  AddTeamMemberDto,
} from './dto';
import { AvatarStorageService } from './avatar-storage.service';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];
const JPEG_SIG = [0xff, 0xd8, 0xff];
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5MB

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class UserController {
  constructor(
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    private readonly avatarStorage: AvatarStorageService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('auth/me')
  @Get('users/me')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User and org data' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getMe(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    try {
      let orgId = user.orgId;
      if (!orgId) {
        const orgResult = await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
            userId: user.userId,
          }),
        );
        orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
        if (!orgId) {
          throw new RpcException({
            code: 'NOT_FOUND',
            message:
              'User profile is not initialized. Please register again to create organization profile.',
          });
        }
      }
      const data = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ME, {
          userId: user.userId,
          orgId,
        }),
      );
      const mfa = (await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.MFA_STATUS, {
          userId: user.userId,
        }),
      ).catch(() => ({ mfaEnabled: false }))) as { mfaEnabled?: boolean };
      const enriched =
        data && typeof data === 'object'
          ? {
              ...(data as Record<string, unknown>),
              user: {
                ...(data as { user?: Record<string, unknown> }).user,
                mfaEnabled: !!mfa.mfaEnabled,
              },
            }
          : data;
      return wrapResponse(enriched, undefined, this.reqId(req));
    } catch (err) {
      if (err instanceof RpcException) {
        throw err;
      }
      const payload =
        err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code =
        (payload.code as string) ??
        (payload.response as Record<string, unknown>)?.code ??
        'INTERNAL_ERROR';
      const message =
        (payload.message as string) ??
        (payload.response as Record<string, unknown>)?.message ??
        (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Patch('auth/me')
  @Patch('users/me')
  @ApiOperation({ summary: 'Update current user profile' })
  @ApiResponse({ status: 200, description: 'Updated' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  async updateMe(
    @CurrentUser() user: IAuthUser,
    @Body() dto: UpdateMeDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ME, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('auth/me/avatar')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('avatar'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { avatar: { type: 'string', format: 'binary' } },
      required: ['avatar'],
    },
  })
  @ApiOperation({ summary: 'Upload profile image (MinIO, PNG/JPEG → WebP)' })
  @ApiResponse({ status: 200, description: 'Avatar updated' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size' })
  async uploadMyAvatar(
    @CurrentUser() user: IAuthUser,
    @UploadedFile() file: { buffer?: Buffer; mimetype?: string },
    @Req() req: { requestId?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException({
        code: 'MISSING_FILE',
        message: 'No file uploaded',
      });
    }
    if (file.buffer.length > MAX_AVATAR_BYTES) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: 'Avatar must be at most 5MB',
      });
    }
    if (!file.buffer.length || file.buffer.length < 4) {
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG',
      });
    }
    const isPng =
      file.buffer[0] === PNG_SIG[0] &&
      file.buffer[1] === PNG_SIG[1] &&
      file.buffer[2] === PNG_SIG[2] &&
      file.buffer[3] === PNG_SIG[3];
    const isJpeg =
      file.buffer[0] === JPEG_SIG[0] &&
      file.buffer[1] === JPEG_SIG[1] &&
      file.buffer[2] === JPEG_SIG[2];
    if (!isPng && !isJpeg) {
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG',
      });
    }
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    if (!orgId) {
      throw new BadRequestException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
      });
    }
    const webp = await sharp(file.buffer).webp({ quality: 85 }).toBuffer();
    const key = this.avatarStorage.buildKey(orgId, user.userId);
    await this.avatarStorage.upload(webp, key);
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ME, {
        userId: user.userId,
        orgId,
        avatarUrl: key,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('auth/me/avatar')
  @ApiOperation({ summary: 'Stream current user profile image' })
  @ApiResponse({ status: 200, description: 'Image (image/webp)' })
  @ApiResponse({ status: 404, description: 'No avatar set' })
  async getMyAvatar(@CurrentUser() user: IAuthUser, @Res() res: Response) {
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    const me = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ME, {
        userId: user.userId,
        orgId,
      }),
    );
    const avatarUrl =
      (me as { user?: { avatarUrl?: string | null } })?.user?.avatarUrl ??
      (me as { avatarUrl?: string | null })?.avatarUrl ??
      null;
    if (!AvatarStorageService.isAvatarPath(avatarUrl)) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No avatar set' },
      });
      return;
    }
    const stream = await this.avatarStorage.getStream(avatarUrl!);
    if (!stream) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Avatar file not found' },
      });
      return;
    }
    res.setHeader('Content-Type', 'image/webp');
    stream.pipe(res);
  }

  @Delete('auth/me/avatar')
  @ApiOperation({ summary: 'Remove profile image' })
  @ApiResponse({ status: 200, description: 'Avatar removed' })
  async deleteMyAvatar(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    const me = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ME, {
        userId: user.userId,
        orgId,
      }),
    );
    const avatarUrl =
      (me as { user?: { avatarUrl?: string | null } })?.user?.avatarUrl ??
      (me as { avatarUrl?: string | null })?.avatarUrl ??
      null;
    if (AvatarStorageService.isAvatarPath(avatarUrl)) {
      await this.avatarStorage.delete(avatarUrl!);
    }
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ME, {
        userId: user.userId,
        orgId,
        avatarUrl: null,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('auth/change-password')
  @ApiOperation({ summary: 'Change password (authenticated)' })
  @ApiResponse({ status: 200, description: 'Password changed' })
  @ApiResponse({
    status: 400,
    description: 'Validation or wrong current password',
  })
  async changePassword(
    @CurrentUser() user: IAuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.CHANGE_PASSWORD, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('organizations/me')
  @ApiOperation({ summary: 'Get current organization' })
  @ApiResponse({ status: 200, description: 'Organization' })
  async getOrg(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORG, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('organizations/me')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  async updateOrg(
    @CurrentUser() user: IAuthUser,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ORG, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('organizations/me/stats')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async getOrgStats(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORG_STATS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('users')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async listUsers(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: PaginationDto & {
      search?: string;
      role?: string;
      status?: string;
      /** Filter to members of this team (user-svc joins `team_members`). */
      teamId?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_USERS, {
        userId: user.userId,
        orgId: user.orgId,
        page: query.page,
        limit: query.limit,
        search: query.search,
        role: query.role,
        status: query.status,
        teamId: query.teamId,
      }),
    );
    return wrapResponse(
      Array.isArray(data) ? data : ((data as { data?: unknown }).data ?? data),
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req),
    );
  }

  @Get('users/org-peers')
  @ApiOperation({
    summary: 'Search organization members (for starting a DM)',
    description:
      'Returns active users in the same org except the current user. Filter by optional search on email or name.',
  })
  @ApiResponse({ status: 200 })
  async listOrgPeers(
    @CurrentUser() user: IAuthUser,
    @Query() query: { search?: string; limit?: number },
    @Req() req: { requestId?: string },
  ) {
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    const data = await firstValueFrom(
      // Literal subject stays valid if @rwptms/shared dist is behind source
      this.userClient.send('user.list_org_peers', {
        userId: user.userId,
        orgId,
        search: query.search,
        limit: query.limit,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('users/invite')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async inviteUser(
    @CurrentUser() user: IAuthUser,
    @Body() dto: InviteUserDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.INVITE_USER, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('users/invite-bulk')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async inviteBulk(
    @CurrentUser() user: IAuthUser,
    @Body() dto: InviteBulkDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.INVITE_BULK, {
        userId: user.userId,
        orgId: user.orgId,
        invites: dto.invites,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Get user by ID (same org)' })
  @ApiResponse({ status: 200, description: 'User' })
  @ApiResponse({ status: 404, description: 'Not found' })
  async getUser(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
        userId: user.userId,
        orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('users/:id/avatar')
  @ApiOperation({ summary: 'Stream user profile image (same org)' })
  @ApiResponse({ status: 200, description: 'Image (image/webp)' })
  @ApiResponse({ status: 404, description: 'No avatar set' })
  async getUserAvatar(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Res() res: Response,
  ) {
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    const target = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
        userId: user.userId,
        orgId,
        id,
      }),
    );
    if (!AvatarStorageService.isAvatarPath(target?.avatarUrl)) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No avatar set' },
      });
      return;
    }
    const stream = await this.avatarStorage.getStream(target.avatarUrl);
    if (!stream) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Avatar file not found' },
      });
      return;
    }
    res.setHeader('Content-Type', 'image/webp');
    stream.pipe(res);
  }

  @Post('users/:id/avatar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @UseInterceptors(FileInterceptor('avatar'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { avatar: { type: 'string', format: 'binary' } },
      required: ['avatar'],
    },
  })
  @ApiOperation({ summary: 'Upload profile image for a user (admin, MinIO)' })
  @ApiResponse({ status: 200, description: 'User with updated avatarUrl' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async uploadUserAvatar(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UploadedFile() file: { buffer?: Buffer; mimetype?: string },
    @Req() req: { requestId?: string },
  ) {
    if (!file?.buffer) {
      throw new BadRequestException({
        code: 'MISSING_FILE',
        message: 'No file uploaded',
      });
    }
    if (file.buffer.length > MAX_AVATAR_BYTES) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: 'Avatar must be at most 5MB',
      });
    }
    if (!file.buffer.length || file.buffer.length < 4) {
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG',
      });
    }
    const isPng =
      file.buffer[0] === PNG_SIG[0] &&
      file.buffer[1] === PNG_SIG[1] &&
      file.buffer[2] === PNG_SIG[2] &&
      file.buffer[3] === PNG_SIG[3];
    const isJpeg =
      file.buffer[0] === JPEG_SIG[0] &&
      file.buffer[1] === JPEG_SIG[1] &&
      file.buffer[2] === JPEG_SIG[2];
    if (!isPng && !isJpeg) {
      throw new BadRequestException({
        code: 'INVALID_FILE_TYPE',
        message: 'File must be PNG or JPEG',
      });
    }
    let orgId = user.orgId;
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    if (!orgId) {
      throw new BadRequestException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
      });
    }
    // Ensure target user exists and is in same org (GET_USER throws if not)
    await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
        userId: user.userId,
        orgId,
        id,
      }),
    );
    const webp = await sharp(file.buffer).webp({ quality: 85 }).toBuffer();
    const key = this.avatarStorage.buildKey(orgId, id);
    await this.avatarStorage.upload(webp, key);
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_USER, {
        userId: user.userId,
        orgId,
        id,
        avatarUrl: key,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('users/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async updateUser(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_USER, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('users/:id/deactivate')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async deactivateUser(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.DEACTIVATE_USER, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('users/:id/activate')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async activateUser(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.ACTIVATE_USER, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('users/:id/activity-summary')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async getActivitySummary(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: { startDate?: string; endDate?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ACTIVITY_SUMMARY, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('teams')
  async listTeams(
    @CurrentUser() user: IAuthUser,
    @Query() query: PaginationDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_TEAMS, {
        userId: user.userId,
        orgId: user.orgId,
        page: query.page,
        limit: query.limit,
      }),
    );
    return wrapResponse(
      Array.isArray(data) ? data : ((data as { data?: unknown }).data ?? data),
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req),
    );
  }

  @Post('teams')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async createTeam(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateTeamDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.CREATE_TEAM, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('teams/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async updateTeam(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateTeamDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_TEAM, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('teams/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async deleteTeam(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.DELETE_TEAM, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('teams/:id/members')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async addTeamMember(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AddTeamMemberDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.ADD_TEAM_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        teamId: id,
        memberUserId: dto.userId,
        role: dto.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('teams/:id/members/:userId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async removeTeamMember(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('userId', new ParseUUIDPipe({ version: '4' })) memberUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.REMOVE_TEAM_MEMBER, {
        userId: user.userId,
        orgId: user.orgId,
        teamId: id,
        memberUserId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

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
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import type { Response } from 'express';
import sharp from 'sharp';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, RequiresSeat, EntitlementGuard, AuditAction } from '@rwptms/shared';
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
  ApiErrorResponseDto,
  InviteBulkResponseDto,
  InviteUserResponseDto,
  MeResponseDto,
  OrganizationResponseDto,
  OrgStatsResponseDto,
  SimpleSuccessResponseDto,
  TeamMemberResponseDto,
  TeamPaginatedResponseDto,
  TeamResponseDto,
  UserActionResponseDto,
  UserActivitySummaryResponseDto,
  UserCollectionResponseDto,
  UserPaginatedResponseDto,
  UserResponseDto,
  TeamsListResponseDto,
  UsersListResponseDto,
} from './dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { AvatarStorageService } from './avatar-storage.service';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';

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
  @ApiOkResponse({
    description: 'Current user profile and organization details.',
    type: MeResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing/invalid access token.',
    type: ApiErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'User or organization not found / profile not initialized.',
    type: ApiErrorResponseDto,
  })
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
  @ApiOperation({
    summary: 'Update current user profile',
    description:
      'Updates allowed user fields for the authenticated user. Only provided fields are changed (partial update).',
  })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation error.',
    type: ApiErrorResponseDto,
  })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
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
  @ApiOkResponse({
    description: 'Updates the current user avatar and returns updated profile.',
    type: MeResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Missing file, invalid file type, or file too large.',
    type: ApiErrorResponseDto,
  })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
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
  @ApiOkResponse({
    description: 'Image stream (image/webp).',
    content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiNotFoundResponse({
    description: 'No avatar set or avatar file not found.',
    type: ApiErrorResponseDto,
  })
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
  @ApiOkResponse({
    description: 'Removes avatar and returns updated profile.',
    type: MeResponseDto,
  })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Change password (authenticated)',
    description:
      'Validates the current password with auth service, updates the password hash, and may revoke existing sessions depending on auth policy.',
  })
  @ApiOkResponse({ type: SimpleSuccessResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation error or wrong current password.',
    type: ApiErrorResponseDto,
  })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Get current organization',
    description:
      'Returns organization profile for the authenticated user’s org.',
  })
  @ApiOkResponse({
    description: 'Organization profile.',
    type: OrganizationResponseDto,
  })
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
  @ApiOperation({
    summary: 'Update current organization (org admin)',
    description:
      'Updates allowed organization fields such as name, timezone, working hours, work days, and agent attendance enforcement.',
  })
  @ApiOkResponse({
    description: 'Updated organization.',
    type: OrganizationResponseDto,
  })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Organization stats (admins/managers)',
    description:
      'Returns aggregate organization statistics such as user count and team count.',
  })
  @ApiOkResponse({
    type: OrgStatsResponseDto,
  })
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
  @ApiOperation({
    summary: 'List org users (and team members when teamId is set)',
    description:
      'Returns a paginated list of users in the current organization. **Pass query `teamId`** to return only members of that team (team roster). Other optional filters: `search`, `role`, `status`, plus `page` and `limit`.',
  })
  @ApiOkResponse({ type: UserPaginatedResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async listUsers(
    @CurrentUser() user: IAuthUser,
    @Query() query: ListUsersQueryDto,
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
  @ApiOkResponse({
    description: 'List of peers (active users) in the same org.',
    type: UserPaginatedResponseDto,
  })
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
  @UseGuards(RolesGuard, EntitlementGuard)
  @RequiresSeat()
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary: 'Invite a user to the organization',
    description:
      'Creates an invited user (status=invited) and generates an invitation token to be sent via email by notification/event services.',
  })
  @ApiOkResponse({ type: InviteUserResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiEntitlementForbiddenResponse()
  @AuditAction('user.invited', 'user')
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
  @UseGuards(RolesGuard, EntitlementGuard)
  @RequiresSeat()
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary: 'Bulk invite users',
    description:
      'Creates multiple invitations in one request. Each item returns either an invited user + token or an error message for that item.',
  })
  @ApiOkResponse({ type: InviteBulkResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiEntitlementForbiddenResponse()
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

  @Post('users/:id/invite-resend')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary: 'Resend pending invite email',
    description:
      'Regenerates invite token for a pending invited user and sends invitation email again.',
  })
  @ApiOkResponse({ type: InviteUserResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async resendInvite(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.RESEND_INVITE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('users/:id/pending-invite')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  @ApiOperation({
    summary: 'Hard delete pending invited user',
    description:
      'Permanently deletes a user record only when status is invited, and revokes outstanding invite tokens.',
  })
  @ApiOkResponse({ type: UserActionResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async deletePendingInvite(
    @CurrentUser() user: IAuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.DELETE_PENDING_INVITE, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Get user by ID (same org)' })
  @ApiOkResponse({
    description: 'User record.',
    type: UserResponseDto,
  })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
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
  @ApiOkResponse({
    description: 'Image stream (image/webp).',
    content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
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
  @ApiOkResponse({
    description: 'Uploads avatar and returns updated user record.',
    type: UserResponseDto,
  })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Update a user (admins/managers)',
    description:
      'Updates allowed fields for a user in the same organization. Emits an event when the role changes.',
  })
  @ApiOkResponse({
    description: 'Updated user record.',
    type: UserResponseDto,
  })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @AuditAction('user.role_changed', 'user')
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
  @ApiOperation({
    summary: 'Deactivate a user (admins/managers)',
    description:
      'Deactivates the user in user service and revokes tokens via auth service to immediately block access.',
  })
  @ApiOkResponse({
    description: 'Deactivated user record.',
    type: UserResponseDto,
  })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @AuditAction('user.deactivated', 'user')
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
  @ApiOperation({
    summary: 'Activate a user (admins/managers)',
    description: 'Activates an inactive/invited user.',
  })
  @ApiOkResponse({
    type: UserResponseDto,
  })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Get activity summary for a user (admins/managers)',
    description:
      'Fetches a rollup summary (via agent service) for the selected user and optional date range.',
  })
  @ApiOkResponse({
    type: UserActivitySummaryResponseDto,
  })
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
  @ApiOperation({
    summary: 'List teams in the organization',
    description: 'Returns paginated teams in the current organization.',
  })
  @ApiOkResponse({ type: TeamPaginatedResponseDto })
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
  @ApiOperation({
    summary: 'Create a team (admins/managers)',
    description:
      'Creates a new team and emits a team.created event for downstream consumers.',
  })
  @ApiOkResponse({ type: TeamResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Update a team (admins/managers)',
    description:
      'Updates team fields. Emits a team.renamed event when the team name changes.',
  })
  @ApiOkResponse({ type: TeamResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Delete a team (admins/managers)',
    description: 'Deletes a team and emits a team.deleted event.',
  })
  @ApiOkResponse({ type: SimpleSuccessResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Add a team member (admins/managers)',
    description:
      'Adds a user to a team (if not already a member) and emits a team.member_added event.',
  })
  @ApiOkResponse({ type: TeamMemberResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Remove a team member (admins/managers)',
    description:
      'Removes a user from a team and emits a team.member_removed event.',
  })
  @ApiOkResponse({ type: SimpleSuccessResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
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

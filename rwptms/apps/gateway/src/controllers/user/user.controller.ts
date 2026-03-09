import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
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

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class UserController {
  constructor(
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('auth/me')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User and org data' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getMe(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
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
            message: 'User profile is not initialized. Please register again to create organization profile.',
          });
        }
      }
      const data = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ME, {
          userId: user.userId,
          orgId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      if (err instanceof RpcException) {
        throw err;
      }
      const payload = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = (payload.code as string) ?? (payload.response as Record<string, unknown>)?.code ?? 'INTERNAL_ERROR';
      const message = (payload.message as string) ?? (payload.response as Record<string, unknown>)?.message ?? (err instanceof Error ? err.message : 'An unexpected error occurred');
      throw new RpcException({ code, message });
    }
  }

  @Patch('auth/me')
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

  @Post('auth/change-password')
  @ApiOperation({ summary: 'Change password (authenticated)' })
  @ApiResponse({ status: 200, description: 'Password changed' })
  @ApiResponse({ status: 400, description: 'Validation or wrong current password' })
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
  async getOrg(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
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
  async getOrgStats(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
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
    @Query() query: PaginationDto & { search?: string; role?: string; status?: string },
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
      }),
    );
    return wrapResponse(
      Array.isArray(data) ? data : (data as { data?: unknown }).data ?? data,
      (data as { meta?: IPaginationMeta }).meta,
      this.reqId(req),
    );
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
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async getUser(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('users/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)
  async updateUser(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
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
    @Param('id') id: string,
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
    @Param('id') id: string,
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
    @Param('id') id: string,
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
      Array.isArray(data) ? data : (data as { data?: unknown }).data ?? data,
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
    @Param('id') id: string,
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
    @Param('id') id: string,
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
    @Param('id') id: string,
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
    @Param('id') id: string,
    @Param('userId') memberUserId: string,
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

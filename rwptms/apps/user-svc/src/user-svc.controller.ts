import { Controller, Inject } from '@nestjs/common';
import {
  MessagePattern,
  EventPattern,
  Payload,
  RpcException,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { Organization } from './entities/organization.entity';
import { TeamMember } from './entities/team-member.entity';
import { UserService } from './services/user.service';
import { TeamService } from './services/team.service';
import { UserStatus, UserRole } from '@rwptms/shared';
import { v4 as uuidv4 } from 'uuid';

function slugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

@Controller()
export class UserSvcController {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Organization)
    private readonly orgRepo: Repository<Organization>,
    @InjectRepository(TeamMember)
    private readonly teamMemberRepo: Repository<TeamMember>,
    private readonly userService: UserService,
    private readonly teamService: TeamService,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  @MessagePattern(NATS_PATTERNS.USER.CREATE_ORG_AND_USER)
  async createOrgAndUser(
    @Payload()
    payload: {
      orgName: string;
      userId: string;
      email: string;
      firstName?: string;
      lastName?: string;
      timezone?: string;
    },
  ) {
    const baseSlug = slugFromName(payload.orgName) || 'org';
    let slug = baseSlug;
    let n = 0;
    while (await this.orgRepo.findOne({ where: { slug } })) {
      slug = `${baseSlug}-${++n}`;
    }
    const org = await this.orgRepo.save(
      this.orgRepo.create({
        name: payload.orgName.trim(),
        slug,
        timezone: payload.timezone ?? 'UTC',
      }),
    );
    const user = await this.userRepo.save(
      this.userRepo.create({
        id: payload.userId,
        organizationId: org.id,
        email: payload.email.toLowerCase(),
        firstName: (payload.firstName ?? '').trim(),
        lastName: (payload.lastName ?? '').trim(),
        role: UserRole.ORG_ADMIN,
        status: UserStatus.ACTIVE,
        timezone: payload.timezone ?? 'UTC',
      }),
    );

    this.eventClient.emit('org.registered', {
      orgId: org.id,
      adminUserId: user.id,
      memberIds: [user.id],
    });

    return { orgId: org.id, user, organization: org };
  }

  /** Literal subject avoids BAD_SUBJECT if `dist/libs/shared` is stale (run `nest build shared`). */
  @MessagePattern('user.resolve_mention_labels')
  async resolveMentionLabels(
    @Payload() payload: { orgId: string; labels: string[] },
  ): Promise<Record<string, string | null>> {
    return this.userService.resolveMentionLabels(payload.orgId, payload.labels ?? []);
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER)
  async getOrgIdForUser(@Payload() payload: { userId: string }) {
    const user = await this.userRepo.findOne({
      where: { id: payload.userId },
      relations: ['organization'],
    });
    return {
      orgId: user?.organizationId ?? null,
      role: user?.role ?? null,
      orgPlan: user?.organization?.plan ?? null,
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_USER_TEAM_IDS)
  async listUserTeamIds(
    @Payload() payload: { userId: string; orgId: string; targetUserId?: string },
  ) {
    const targetUserId = payload.targetUserId?.trim() || payload.userId;
    await this.userService.assertSameOrg(targetUserId, payload.orgId);
    const rows = await this.teamMemberRepo.find({
      where: { userId: targetUserId },
      select: ['teamId'],
    });
    return { teamIds: rows.map((row) => row.teamId) };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_INVITED_USER_FOR_ACCEPT)
  async getInvitedUserForAccept(
    @Payload() payload: { orgId: string; email: string },
  ) {
    const user = await this.userRepo.findOne({
      where: {
        organizationId: payload.orgId,
        email: payload.email.toLowerCase(),
      },
    });
    if (!user) return { user: null };
    return {
      user: {
        id: user.id,
        organizationId: user.organizationId,
        email: user.email,
        role: user.role,
        status: user.status,
      },
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.ACTIVATE_INVITED_USER)
  async activateInvitedUser(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      email: string;
      role: string;
      firstName?: string;
      lastName?: string;
    },
  ) {
    const user = await this.userRepo.findOne({
      where: {
        id: payload.userId,
        organizationId: payload.orgId,
        email: payload.email.toLowerCase(),
      },
    });
    if (!user) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Invited user not found',
      });
    }
    user.role = payload.role as never;
    user.status = UserStatus.ACTIVE;
    if (payload.firstName?.trim()) user.firstName = payload.firstName.trim();
    if (payload.lastName?.trim()) user.lastName = payload.lastName.trim();
    const updated = await this.userRepo.save(user);

    const peerUserIds = await this.userService.listActiveUserIdsInOrgExcluding(
      payload.orgId,
      payload.userId,
    );
    const display = [updated.firstName, updated.lastName]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    this.eventClient.emit('user.registered', {
      userId: payload.userId,
      orgId: payload.orgId,
      userName: display || undefined,
      peerUserIds,
    });

    return { user: updated };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ME)
  async getMe(@Payload() payload: { userId: string; orgId: string }) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const user = await this.userRepo.findOne({
      where: { id: payload.userId, organizationId: payload.orgId },
    });
    if (!user)
      throw new RpcException({ code: 'NOT_FOUND', message: 'User not found' });
    const org = await this.orgRepo.findOne({ where: { id: payload.orgId } });
    return { user, organization: org };
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_ME)
  async updateMe(
    @Payload()
    payload: { userId: string; orgId: string } & Record<string, unknown>,
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const { userId, orgId, ...dto } = payload;
    const user = await this.userService.getUser(userId, orgId);
    const allowed = [
      'firstName',
      'lastName',
      'avatarUrl',
      'department',
      'jobTitle',
      'phone',
      'timezone',
    ];
    const update: Record<string, unknown> = {};
    for (const k of allowed) {
      if ((dto as Record<string, unknown>)[k] !== undefined)
        update[k] = (dto as Record<string, unknown>)[k];
    }
    return this.userService.updateUser(userId, update as never, orgId);
  }

  @MessagePattern(NATS_PATTERNS.USER.CHANGE_PASSWORD)
  async changePassword(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      currentPassword?: string;
      newPassword?: string;
    },
  ) {
    const result = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.CHANGE_PASSWORD, payload),
    );
    return result;
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ORG)
  async getOrg(@Payload() payload: { userId: string; orgId: string }) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const org = await this.orgRepo.findOne({ where: { id: payload.orgId } });
    if (!org)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
      });
    return org;
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_ORG)
  async updateOrg(
    @Payload()
    payload: { userId: string; orgId: string } & Record<string, unknown>,
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const { userId, orgId, ...dto } = payload;
    const org = await this.orgRepo.findOne({ where: { id: orgId } });
    if (!org)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
      });
    const allowed = [
      'name',
      'logoUrl',
      'timezone',
      'workStartTime',
      'workEndTime',
      'workDays',
    ] as const;
    for (const k of allowed) {
      const v = (dto as Record<string, unknown>)[k];
      if (v !== undefined) {
        Object.assign(org, { [k]: v });
      }
    }
    return this.orgRepo.save(org);
  }

  /** Internal (report-svc cron, jobs): list active user ids — no caller userId check. */
  @MessagePattern(NATS_PATTERNS.USER.LIST_ORG_MEMBER_IDS)
  async listOrgMemberIds(@Payload() payload: { orgId: string }) {
    const orgId = payload?.orgId?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const userIds = await this.userService.listActiveUserIdsInOrg(orgId);
    return { userIds };
  }

  @MessagePattern(NATS_PATTERNS.USER.RESOLVE_MEMBER_DISPLAY)
  async resolveMemberDisplay(
    @Payload()
    payload: { userId: string; orgId: string; memberIds: string[] },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const ids = Array.isArray(payload.memberIds) ? payload.memberIds : [];
    return this.userService.resolveMemberDisplay(payload.orgId, ids);
  }

  /** Internal (report-svc cron): active managers/admins in the org for digest emails. */
  @MessagePattern(NATS_PATTERNS.USER.LIST_ORG_MANAGERS)
  async listOrgManagers(@Payload() payload: { orgId: string }) {
    const orgId = payload?.orgId?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    const recipients = await this.userService.listOrgManagers(orgId);
    return { recipients };
  }

  /** Internal (report-svc cron): per-user profile snapshot for digest emails. */
  @MessagePattern(NATS_PATTERNS.USER.LOOKUP_USER_PROFILE)
  async lookupUserProfile(
    @Payload() payload: { orgId: string; userId: string },
  ) {
    const orgId = payload?.orgId?.trim();
    const uid = payload?.userId?.trim();
    if (!orgId || !uid) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId and userId are required',
      });
    }
    return (await this.userService.lookupUserProfile(orgId, uid)) ?? null;
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ORG_STATS)
  async getOrgStats(@Payload() payload: { userId: string; orgId: string }) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const [userCount, teamCount] = await Promise.all([
      this.userRepo.count({ where: { organizationId: payload.orgId } }),
      this.teamService
        .listTeams(payload.orgId, { page: 1, limit: 1 })
        .then((r) => r.meta.total),
    ]);
    return { userCount, teamCount };
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_USERS)
  async listUsers(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
      search?: string;
      role?: string;
      status?: string;
      teamId?: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    return this.userService.listUsers(
      payload.orgId,
      {
        search: payload.search,
        role: payload.role as never,
        status: payload.status as never,
        teamId: payload.teamId,
      },
      { page: payload.page, limit: payload.limit },
    );
  }

  /** Literal subject avoids BAD_SUBJECT if `dist/libs/shared` is stale (run `nest build shared`). */
  @MessagePattern('user.list_org_peers')
  async listOrgPeers(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      search?: string;
      limit?: number;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    return this.userService.listOrgPeers(payload.orgId, payload.userId, {
      search: payload.search,
      limit: payload.limit,
    });
  }

  @MessagePattern(NATS_PATTERNS.USER.INVITE_USER)
  async inviteUser(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      email: string;
      role: string;
      firstName?: string;
      lastName?: string;
      avatarUrl?: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const existing = await this.userRepo.findOne({
      where: {
        email: payload.email.toLowerCase(),
        organizationId: payload.orgId,
      },
    });
    if (existing) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Email already in organization',
      });
    }
    const { token } = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_CREATE, {
        orgId: payload.orgId,
        email: payload.email.toLowerCase(),
        role: payload.role,
      }),
    );
    const user = await this.userRepo.save(
      this.userRepo.create({
        id: uuidv4(),
        organizationId: payload.orgId,
        email: payload.email.toLowerCase(),
        firstName: payload.firstName ?? '',
        lastName: payload.lastName ?? '',
        avatarUrl: payload.avatarUrl ?? null,
        role: payload.role as never,
        status: UserStatus.INVITED,
      }),
    );
    this.eventClient.emit('user.invited', {
      userId: user.id,
      email: user.email,
      orgId: payload.orgId,
      invitationToken: token,
      role: user.role,
    });
    return { user, invitationToken: token };
  }

  @MessagePattern(NATS_PATTERNS.USER.INVITE_BULK)
  async inviteBulk(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      invites: Array<{
        email: string;
        role: string;
        firstName?: string;
        lastName?: string;
        avatarUrl?: string;
      }>;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const results: Array<{
      email: string;
      user?: User;
      invitationToken?: string;
      error?: string;
    }> = [];
    for (const inv of payload.invites) {
      try {
        const { user, invitationToken } = await this.inviteUser({
          ...payload,
          email: inv.email,
          role: inv.role,
          firstName: inv.firstName,
          lastName: inv.lastName,
          avatarUrl: inv.avatarUrl,
        });
        results.push({ email: inv.email, user, invitationToken });
      } catch (e) {
        results.push({
          email: inv.email,
          error: e instanceof Error ? e.message : 'Unknown error',
        });
      }
    }
    return { results };
  }

  @MessagePattern(NATS_PATTERNS.USER.RESEND_INVITE)
  async resendInvite(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const target = await this.userRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!target) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'User not found',
      });
    }
    if (target.status !== UserStatus.INVITED) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Can only resend invites for pending invited users',
      });
    }

    await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_REVOKE, {
        orgId: payload.orgId,
        email: target.email.toLowerCase(),
      }),
    );
    const { token } = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_CREATE, {
        orgId: payload.orgId,
        email: target.email.toLowerCase(),
        role: target.role,
      }),
    );

    this.eventClient.emit('user.invited', {
      userId: target.id,
      email: target.email,
      orgId: payload.orgId,
      invitationToken: token,
      role: target.role,
    });

    return { user: target, invitationToken: token };
  }

  @MessagePattern(NATS_PATTERNS.USER.DELETE_PENDING_INVITE)
  async deletePendingInvite(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const target = await this.userRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!target) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'User not found',
      });
    }
    if (target.status !== UserStatus.INVITED) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Only pending invited users can be permanently deleted',
      });
    }

    await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_REVOKE, {
        orgId: payload.orgId,
        email: target.email.toLowerCase(),
      }),
    );
    await this.userRepo.delete({ id: target.id, organizationId: payload.orgId });

    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_USER)
  async getUser(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    return this.userService.getUser(payload.id, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_USER)
  async updateUser(
    @Payload()
    payload: { userId: string; orgId: string; id: string } & Record<
      string,
      unknown
    >,
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const { userId, orgId, id, ...dto } = payload;
    const user = await this.userService.getUser(id, orgId);
    const oldRole = user.role;
    const updated = await this.userService.updateUser(id, dto as never, orgId);
    if (dto.role !== undefined && dto.role !== oldRole) {
      this.eventClient.emit('user.role_changed', {
        userId: id,
        orgId,
        oldRole,
        newRole: dto.role,
      });
    }
    return updated;
  }

  @MessagePattern(NATS_PATTERNS.USER.DEACTIVATE_USER)
  async deactivateUser(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const user = await this.userService.deactivateUser(
      payload.id,
      payload.orgId,
    );
    await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.REVOKE_USER, {
        userId: payload.id,
      }),
    );
    this.eventClient.emit('user.deactivated', {
      userId: payload.id,
      orgId: payload.orgId,
    });
    return user;
  }

  @MessagePattern(NATS_PATTERNS.USER.ACTIVATE_USER)
  async activateUser(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const user = await this.userService.activateUser(payload.id, payload.orgId);
    this.eventClient.emit('user.activated', {
      userId: payload.id,
      orgId: payload.orgId,
    });
    return user;
  }

  @EventPattern('user.deactivated')
  async onUserDeactivated(
    @Payload() payload: { userId: string; orgId?: string },
  ) {
    await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.REVOKE_USER, {
        userId: payload.userId,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ACTIVITY_SUMMARY)
  async getActivitySummary(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    await this.userService.getUser(payload.id, payload.orgId);
    try {
      const result = await firstValueFrom(
        this.agentClient.send(NATS_PATTERNS.AGENT.GET_ACTIVITY_SUMMARY, {
          userId: payload.id,
          startDate: payload.startDate,
          endDate: payload.endDate,
        }),
      );
      return result;
    } catch {
      return { summary: [], totalMinutes: 0 };
    }
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_TEAMS)
  async listTeams(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    return this.teamService.listTeams(payload.orgId, {
      page: payload.page,
      limit: payload.limit,
    });
  }

  @MessagePattern(NATS_PATTERNS.USER.CREATE_TEAM)
  async createTeam(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      name: string;
      description?: string;
      managerId?: string;
      color?: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const managerId = payload.managerId ?? payload.userId;
    await this.userService.assertSameOrg(managerId, payload.orgId);
    const team = await this.teamService.createTeam(payload.orgId, {
      name: payload.name,
      description: payload.description,
      managerId,
      creatorUserId: payload.userId,
      color: payload.color,
    });

    const memberIds = await this.teamService.listMemberUserIds(team.id);
    this.eventClient.emit('team.created', {
      teamId: team.id,
      teamName: team.name,
      orgId: payload.orgId,
      memberIds,
      managerIds: team.managerId ? [team.managerId] : [],
      createdBy: payload.userId,
    });

    return team;
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_TEAM)
  async updateTeam(
    @Payload()
    payload: { userId: string; orgId: string; id: string } & Record<
      string,
      unknown
    >,
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const { id, orgId, ...dto } = payload;
    const before = await this.teamService.getTeam(id, orgId);
    const updated = await this.teamService.updateTeam(id, orgId, dto as never);
    if (
      typeof dto.name === 'string' &&
      dto.name.trim() !== '' &&
      dto.name !== before.name
    ) {
      this.eventClient.emit('team.renamed', {
        teamId: id,
        oldName: before.name,
        newName: updated.name,
        orgId,
      });
    }
    return updated;
  }

  @MessagePattern(NATS_PATTERNS.USER.DELETE_TEAM)
  async deleteTeam(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    this.eventClient.emit('team.deleted', {
      teamId: payload.id,
      orgId: payload.orgId,
    });
    await this.teamService.deleteTeam(payload.id, payload.orgId);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.USER.ADD_TEAM_MEMBER)
  async addTeamMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      teamId: string;
      memberUserId: string;
      role?: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    const member = await this.teamService.addMember(
      payload.teamId,
      payload.memberUserId,
      payload.orgId,
    );
    this.eventClient.emit('team.member_added', {
      teamId: payload.teamId,
      userId: payload.memberUserId,
      orgId: payload.orgId,
    });
    return member;
  }

  @MessagePattern(NATS_PATTERNS.USER.REMOVE_TEAM_MEMBER)
  async removeTeamMember(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      teamId: string;
      memberUserId: string;
    },
  ) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    await this.teamService.removeMember(
      payload.teamId,
      payload.memberUserId,
      payload.orgId,
    );
    this.eventClient.emit('team.member_removed', {
      teamId: payload.teamId,
      userId: payload.memberUserId,
      orgId: payload.orgId,
    });
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_ORGS)
  async listOrgs(@Payload() payload: { page?: number; limit?: number }) {
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const [data, total] = await this.orgRepo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_ORG_PLAN)
  async updateOrgPlan(
    @Payload()
    payload: {
      targetOrgId: string;
      plan?: string;
      maxUsers?: number;
    },
  ) {
    const org = await this.orgRepo.findOne({
      where: { id: payload.targetOrgId },
    });
    if (!org)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
      });
    if (payload.plan !== undefined) org.plan = payload.plan;
    if (payload.maxUsers !== undefined) org.maxUsers = payload.maxUsers;
    await this.orgRepo.save(org);
    this.eventClient.emit('org.plan_changed', {
      orgId: org.id,
      plan: org.plan,
      maxUsers: org.maxUsers,
    });
    return org;
  }

  @MessagePattern(NATS_PATTERNS.USER.PLATFORM_STATS)
  async platformStats() {
    const [totalOrgs, totalUsers] = await Promise.all([
      this.orgRepo.count(),
      this.userRepo.count(),
    ]);
    return { totalOrgs, totalUsers };
  }
}

import { Controller, Inject } from '@nestjs/common';
import {
  MessagePattern,
  EventPattern,
  Payload,
  RpcException,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import {
  NATS_PATTERNS,
  UserStatus,
  UserRole,
  NATS_INTERNAL_CALLERS,
  assertNatsInternalCaller,
  normalizePersonName,
} from '@rwptms/shared';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, QueryFailedError, FindOptionsWhere, In } from 'typeorm';
import { User } from './entities/user.entity';
import { Organization } from './entities/organization.entity';
import { TeamMember } from './entities/team-member.entity';
import { UserService } from './services/user.service';
import { TeamService } from './services/team.service';
import { v4 as uuidv4 } from 'uuid';
import { workspaceUrlFromOrg } from './utils/workspace-url';

function slugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Match memberships by global auth id, including legacy rows where users.id === auth_users.id. */
function membershipAuthWhere(
  authUserId: string,
  extra?: Partial<FindOptionsWhere<User>>,
): FindOptionsWhere<User>[] {
  return [
    { authUserId, ...extra },
    { id: authUserId, ...extra },
  ];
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
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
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
        authUserId: payload.userId,
        organizationId: org.id,
        email: payload.email.toLowerCase(),
        firstName: normalizePersonName(payload.firstName),
        lastName: normalizePersonName(payload.lastName),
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

    // Create free subscription in billing-svc (fire-and-forget)
    this.billingClient.emit(NATS_PATTERNS.BILLING.CREATE_FREE_SUBSCRIPTION, {
      orgId: org.id,
      billingEmail: payload.email.toLowerCase(),
    });

    return { orgId: org.id, user, organization: org, slug };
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
      authUserId: user?.authUserId ?? user?.id ?? null,
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.RESOLVE_AUTH_USER_ID)
  async resolveAuthUserId(@Payload() payload: { membershipUserId: string }) {
    const user = await this.userRepo.findOne({
      where: { id: payload.membershipUserId },
    });
    return { authUserId: user?.authUserId ?? user?.id ?? null };
  }

  private toMembershipDto(user: User & { organization: Organization }) {
    return {
      orgId: user.organizationId,
      orgName: user.organization.name,
      slug: user.organization.slug,
      role: user.role,
      userId: user.id,
      authUserId: user.authUserId,
      status: user.status,
      orgIsActive: user.organization.isActive,
      workspaceUrl: workspaceUrlFromOrg(user.organization),
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_MEMBERSHIPS_FOR_AUTH_USER)
  async listMembershipsForAuthUser(
    @Payload() payload: { authUserId: string; loginEligible?: boolean },
  ) {
    const users = await this.userRepo.find({
      where: membershipAuthWhere(payload.authUserId),
      relations: ['organization'],
      order: { createdAt: 'ASC' },
    });
    let memberships = users.map((u) => this.toMembershipDto(u));
    if (payload.loginEligible) {
      memberships = memberships.filter(
        (m) =>
          m.status === UserStatus.ACTIVE &&
          m.orgIsActive !== false,
      );
    }
    return { memberships };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_MEMBERSHIP)
  async getMembership(
    @Payload() payload: { authUserId: string; orgId: string },
  ) {
    const user = await this.userRepo.findOne({
      where: membershipAuthWhere(payload.authUserId, {
        organizationId: payload.orgId,
      }),
      relations: ['organization'],
    });
    if (!user) return { membership: null };
    return { membership: this.toMembershipDto(user) };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_MEMBERSHIP_BY_SLUG)
  async getMembershipBySlug(
    @Payload() payload: { authUserId: string; slug: string },
  ) {
    const user = await this.userRepo.findOne({
      where: membershipAuthWhere(payload.authUserId, {
        organization: { slug: payload.slug.toLowerCase() },
      }),
      relations: ['organization'],
    });
    if (!user) return { membership: null };
    return { membership: this.toMembershipDto(user) };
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
      authUserId?: string;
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
    if (payload.authUserId?.trim()) {
      user.authUserId = payload.authUserId.trim();
    }
    user.role = payload.role as never;
    user.status = UserStatus.ACTIVE;
    if (payload.firstName?.trim()) {
      user.firstName = normalizePersonName(payload.firstName);
    }
    if (payload.lastName?.trim()) {
      user.lastName = normalizePersonName(payload.lastName);
    }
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

    // Increment seat count in billing-svc (fire-and-forget; do not block user activation)
    this.billingClient.emit(NATS_PATTERNS.BILLING.INCREMENT_SEATS, { orgId: payload.orgId });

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
      'requireAgentForCheckin',
      'autoCheckoutOnAgentStop',
    ] as const;
    for (const k of allowed) {
      const v = (dto as Record<string, unknown>)[k];
      if (v !== undefined) {
        if (k === 'requireAgentForCheckin' || k === 'autoCheckoutOnAgentStop') {
          Object.assign(org, { [k]: Boolean(v) });
        } else {
          Object.assign(org, { [k]: v });
        }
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
    const [userCount, teamCount, memberCounts] = await Promise.all([
      this.userRepo.count({ where: { organizationId: payload.orgId } }),
      this.teamService
        .listTeams(payload.orgId, { page: 1, limit: 1 })
        .then((r) => r.meta.total),
      this.userService.getMemberCounts(payload.orgId),
    ]);
    return {
      userCount,
      teamCount,
      memberCounts,
      /** Active users — aligns with billing seats_used after reconcile. */
      seatsUsed: memberCounts.active,
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_MEMBER_COUNTS)
  async getMemberCounts(@Payload() payload: { userId: string; orgId: string }) {
    await this.userService.assertSameOrg(payload.userId, payload.orgId);
    return this.userService.getMemberCounts(payload.orgId);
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
    // super_admin is a platform role — it must never be assigned to customer users.
    if (payload.role === UserRole.SUPER_ADMIN) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'super_admin is not a valid customer role',
      });
    }
    await this.userService.assertSameOrg(payload.userId, payload.orgId);

    // Seat enforcement: check with billing-svc before creating the invite
    try {
      const seatCheck = await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_SEAT_AVAILABILITY, { orgId: payload.orgId }),
      );
      if (seatCheck && seatCheck.available === false) {
        throw new RpcException({
          code: 'SEAT_LIMIT_REACHED',
          message: `You have reached your seat limit (${seatCheck.used}/${seatCheck.purchased}). Purchase more seats or upgrade your plan.`,
          upgradeUrl: `${process.env.PUBLIC_APP_URL ?? 'https://portal.taskio.digital'}/billing/upgrade`,
        });
      }
    } catch (err: any) {
      // Re-throw RpcExceptions (seat limit); swallow connectivity errors so invite still works if billing-svc is down
      if (err?.error?.code === 'SEAT_LIMIT_REACHED' || err?.code === 'SEAT_LIMIT_REACHED') throw err;
    }
    const email = payload.email.toLowerCase();
    const existing = await this.userRepo.findOne({
      where: {
        email,
        organizationId: payload.orgId,
      },
    });
    if (existing) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Email already in organization',
      });
    }
    const existingAnyOrg = await this.userRepo.findOne({ where: { email } });
    const authUserId = existingAnyOrg?.authUserId ?? uuidv4();
    const membershipId = uuidv4();
    const { token } = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.INVITE_CREATE, {
        orgId: payload.orgId,
        email,
        role: payload.role,
      }),
    );
    const user = await this.userRepo.save(
      this.userRepo.create({
        id: membershipId,
        authUserId,
        organizationId: payload.orgId,
        email,
        firstName: normalizePersonName(payload.firstName),
        lastName: normalizePersonName(payload.lastName),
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
    // Decrement seat count in billing-svc (fire-and-forget)
    this.billingClient.emit(NATS_PATTERNS.BILLING.DECREMENT_SEATS, { orgId: payload.orgId });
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
    // Increment seat count in billing-svc (fire-and-forget)
    this.billingClient.emit(NATS_PATTERNS.BILLING.INCREMENT_SEATS, { orgId: payload.orgId });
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
  async listOrgs(
    @Payload()
    payload: { page?: number; limit?: number; search?: string; isActive?: boolean },
  ) {
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const qb = this.orgRepo.createQueryBuilder('o').orderBy('o.createdAt', 'DESC');
    if (payload.search?.trim()) {
      const q = `%${payload.search.trim()}%`;
      qb.andWhere('(o.name ILIKE :q OR o.slug ILIKE :q)', { q });
    }
    if (payload.isActive !== undefined) {
      qb.andWhere('o.isActive = :isActive', { isActive: payload.isActive });
    }
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ORG_BY_ID)
  async getOrgById(
    @Payload() payload: { orgId: string; callerService?: string },
  ) {
    const caller = payload.callerService?.trim();
    if (!caller || !NATS_INTERNAL_CALLERS.includes(caller as (typeof NATS_INTERNAL_CALLERS)[number])) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Unauthorized NATS caller for GET_ORG_BY_ID',
      });
    }
    const org = await this.orgRepo.findOne({ where: { id: payload.orgId } });
    if (!org) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Organization not found' });
    }
    const userCount = await this.userRepo.count({ where: { organizationId: org.id } });
    return { ...org, userCount };
  }

  @MessagePattern(NATS_PATTERNS.USER.GET_ORGS_BY_IDS)
  async getOrgsByIds(
    @Payload() payload: { orgIds: string[]; callerService?: string },
  ) {
    assertNatsInternalCaller(payload.callerService);
    const ids = [...new Set((payload.orgIds ?? []).filter(Boolean))];
    if (!ids.length) return [];
    const orgs = await this.orgRepo.find({ where: { id: In(ids) } });
    return orgs.map((org) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      isActive: org.isActive,
      createdAt: org.createdAt,
    }));
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_ORG_STATUS)
  async updateOrgStatus(
    @Payload() payload: { targetOrgId: string; isActive: boolean },
  ) {
    const org = await this.orgRepo.findOne({ where: { id: payload.targetOrgId } });
    if (!org) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Organization not found' });
    }
    org.isActive = payload.isActive;
    await this.orgRepo.save(org);
    this.eventClient.emit(payload.isActive ? 'org.activated' : 'org.deactivated', {
      orgId: org.id,
      slug: org.slug,
    });
    return org;
  }

  @MessagePattern(NATS_PATTERNS.USER.UPDATE_ORG_TENANT)
  async updateOrgTenant(
    @Payload()
    payload: {
      targetOrgId: string;
      tenantTier?: string;
      dbConnectionKey?: string | null;
      customDomain?: string | null;
    },
  ) {
    const org = await this.orgRepo.findOne({ where: { id: payload.targetOrgId } });
    if (!org) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Organization not found' });
    }
    if (payload.tenantTier !== undefined) org.tenantTier = payload.tenantTier;
    if (payload.dbConnectionKey !== undefined) org.dbConnectionKey = payload.dbConnectionKey;
    if (payload.customDomain !== undefined) org.customDomain = payload.customDomain;
    return this.orgRepo.save(org);
  }

  @MessagePattern(NATS_PATTERNS.USER.CHECK_ORG_ACTIVE)
  async checkOrgActive(@Payload() payload: { orgId: string }) {
    const org = await this.orgRepo.findOne({
      where: { id: payload.orgId },
      select: ['id', 'isActive'],
    });
    return { active: org?.isActive === true };
  }

  @MessagePattern(NATS_PATTERNS.USER.COUNT_BY_ORG)
  async countByOrg(@Payload() payload: { orgId: string }) {
    const count = await this.userRepo.count({
      where: { organizationId: payload.orgId, status: UserStatus.ACTIVE },
    });
    return { count };
  }

  @MessagePattern(NATS_PATTERNS.USER.REQUEST_GDPR_EXPORT)
  async requestGdprExport(@Payload() payload: { orgId: string; userId: string }) {
    throw new RpcException({
      code: 'DEPRECATED',
      message: 'Use compliance-svc via POST /v1/compliance/gdpr/export',
    });
  }

  @MessagePattern(NATS_PATTERNS.USER.REQUEST_GDPR_DELETE)
  async requestGdprDelete(
    @Payload() payload: { orgId: string; userId: string; confirm?: boolean },
  ) {
    throw new RpcException({
      code: 'DEPRECATED',
      message: 'Use compliance-svc via POST /v1/compliance/gdpr/delete',
    });
  }

  @MessagePattern(NATS_PATTERNS.USER.CHECK_LEGAL_HOLD)
  async checkLegalHold(@Payload() payload: { orgId: string }) {
    const org = await this.orgRepo.findOne({
      where: { id: payload.orgId },
      select: ['id', 'legalHold'],
    });
    return { legalHold: org?.legalHold === true };
  }

  @MessagePattern(NATS_PATTERNS.USER.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    const [org, users, teamsResult] = await Promise.all([
      this.orgRepo.findOne({ where: { id: payload.orgId } }),
      this.userRepo.find({
        where: { organizationId: payload.orgId },
        select: [
          'id',
          'email',
          'firstName',
          'lastName',
          'role',
          'status',
          'createdAt',
          'updatedAt',
        ],
      }),
      this.teamService.listTeams(payload.orgId, { page: 1, limit: 1000 }),
    ]);
    return {
      organization: org
        ? {
            id: org.id,
            name: org.name,
            slug: org.slug,
            plan: org.plan,
            timezone: org.timezone,
            createdAt: org.createdAt,
          }
        : null,
      users,
      teams: teamsResult.data,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.LIST_AUTH_USER_IDS)
  async listAuthUserIds(@Payload() payload: { orgId: string }) {
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const users = await this.userRepo.find({
      where: { organizationId: payload.orgId },
      select: ['authUserId'],
    });
    return {
      authUserIds: users.map((u) => u.authUserId).filter((id): id is string => Boolean(id)),
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.PROVISION_SSO_USER)
  async provisionSsoUser(
    @Payload()
    payload: {
      orgId: string;
      email: string;
      firstName?: string;
      lastName?: string;
      role?: string;
    },
  ) {
    const email = payload.email.toLowerCase().trim();
    const existing = await this.userRepo.findOne({
      where: { organizationId: payload.orgId, email },
    });
    if (existing) {
      if (existing.status === 'inactive') {
        existing.status = 'active' as UserStatus;
        await this.userRepo.save(existing);
      }
      return {
        userId: existing.id,
        authUserId: existing.authUserId,
        email: existing.email,
        role: existing.role,
        provisioned: false,
      };
    }

    const role = (payload.role ?? 'employee') as import('@rwptms/shared').UserRole;
    if (role === UserRole.SUPER_ADMIN) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'super_admin is not a valid customer role',
      });
    }

    const existingAnyOrg = await this.userRepo.findOne({ where: { email } });
    const authUserId = existingAnyOrg?.authUserId ?? uuidv4();
    const user = await this.userRepo.save(
      this.userRepo.create({
        id: uuidv4(),
        authUserId,
        organizationId: payload.orgId,
        email,
        firstName: normalizePersonName(payload.firstName),
        lastName: normalizePersonName(payload.lastName),
        role: role as never,
        status: UserStatus.ACTIVE,
      }),
    );
    return {
      userId: user.id,
      authUserId: user.authUserId,
      email: user.email,
      role: user.role,
      provisioned: true,
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    const org = await this.orgRepo.findOne({ where: { id: payload.orgId } });
    if (!org) {
      return { deleted: false, reason: 'not_found' };
    }
    if (org.legalHold) {
      throw new RpcException({
        code: 'LEGAL_HOLD_ACTIVE',
        message: 'Organization is under legal hold',
      });
    }
    const users = await this.userRepo.find({
      where: { organizationId: payload.orgId },
    });
    for (const user of users) {
      user.email = `deleted-${user.id}@anonymized.local`;
      user.firstName = 'Deleted';
      user.lastName = 'User';
      user.status = 'inactive' as UserStatus;
      user.avatarUrl = null;
      user.phone = null;
    }
    if (users.length > 0) {
      await this.userRepo.save(users);
    }
    org.isActive = false;
    org.name = `Deleted Org ${payload.orgId.slice(0, 8)}`;
    await this.orgRepo.save(org);
    return {
      deleted: true,
      orgId: payload.orgId,
      mode: 'anonymized',
      usersAnonymized: users.length,
    };
  }

  @MessagePattern(NATS_PATTERNS.USER.RESOLVE_ORG_BY_SLUG)
  async resolveOrgBySlug(@Payload() payload: { slug: string }) {
    const org = await this.orgRepo.findOne({
      where: { slug: payload.slug.toLowerCase().trim() },
    });
    if (!org) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Organization not found' });
    }
    return { orgId: org.id, slug: org.slug, name: org.name };
  }

  @MessagePattern(NATS_PATTERNS.USER.RESOLVE_MEMBER_BY_EMAIL)
  async resolveMemberByEmail(
    @Payload() payload: { orgId: string; email: string },
  ) {
    const user = await this.userRepo.findOne({
      where: {
        organizationId: payload.orgId,
        email: payload.email.toLowerCase().trim(),
      },
    });
    if (!user) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'User not found in organization' });
    }
    return {
      userId: user.id,
      authUserId: user.authUserId,
      email: user.email,
      role: user.role,
      firstName: user.firstName,
      lastName: user.lastName,
    };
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

  /**
   * Projection sync: billing-svc is the single source of truth for a tenant's
   * plan. We mirror it onto organizations.plan / maxUsers so reads that don't
   * call billing (e.g. the user profile) stay correct.
   */
  @EventPattern('billing.subscription.changed')
  async onBillingSubscriptionChanged(
    @Payload()
    payload: {
      orgId: string;
      planSlug?: string | null;
      maxUsers?: number | null;
    },
  ) {
    if (!payload?.orgId || !payload.planSlug) return;
    const org = await this.orgRepo.findOne({ where: { id: payload.orgId } });
    if (!org) return;
    let dirty = false;
    if (org.plan !== payload.planSlug) {
      org.plan = payload.planSlug;
      dirty = true;
    }
    if (payload.maxUsers != null && org.maxUsers !== payload.maxUsers) {
      org.maxUsers = payload.maxUsers;
      dirty = true;
    }
    if (dirty) await this.orgRepo.save(org);
  }

  @MessagePattern(NATS_PATTERNS.USER.PLATFORM_STATS)
  async platformStats() {
    const [totalOrgs, totalUsers, activeOrgs] = await Promise.all([
      this.orgRepo.count(),
      this.userRepo.count(),
      this.orgRepo.count({ where: { isActive: true } }),
    ]);
    return {
      totalOrgs,
      totalUsers,
      activeOrgs,
      inactiveOrgs: totalOrgs - activeOrgs,
    };
  }

  /**
   * Platform-only: provision an org + associate the already-created auth user
   * as org_admin. Called by platform-svc after AUTH.PROVISION_TENANT_ADMIN.
   */
  @MessagePattern(NATS_PATTERNS.USER.PROVISION_TENANT)
  async provisionTenant(
    @Payload()
    payload: {
      userId: string;
      authUserId: string;
      email: string;
      firstName?: string;
      lastName?: string;
      orgName: string;
      timezone?: string;
      linkedExistingAccount?: boolean;
      activateImmediately?: boolean;
    },
  ) {
    const email = payload.email.toLowerCase();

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

    const membershipActive =
      payload.activateImmediately === true ||
      payload.linkedExistingAccount === true;

    const authUserId = payload.authUserId?.trim() || payload.userId;

    try {
      const user = await this.userRepo.save(
        this.userRepo.create({
          id: payload.userId,
          authUserId,
          organizationId: org.id,
          email,
          firstName: normalizePersonName(payload.firstName),
          lastName: normalizePersonName(payload.lastName),
          role: UserRole.ORG_ADMIN,
          status: membershipActive ? UserStatus.ACTIVE : UserStatus.INVITED,
          timezone: payload.timezone ?? 'UTC',
        }),
      );

      this.eventClient.emit('org.registered', {
        orgId: org.id,
        adminUserId: user.id,
        memberIds: [user.id],
      });

      this.billingClient.emit(NATS_PATTERNS.BILLING.CREATE_FREE_SUBSCRIPTION, {
        orgId: org.id,
        billingEmail: email,
      });

      const workspaceUrl = workspaceUrlFromOrg(org);
      return { orgId: org.id, slug, workspaceUrl, user, organization: org };
    } catch (e) {
      await this.orgRepo.delete({ id: org.id }).catch(() => undefined);
      if (e instanceof QueryFailedError) {
        const pgCode = (e.driverError as { code?: string })?.code;
        if (pgCode === '23505') {
          throw new RpcException({
            code: 'PROVISION_CONFLICT',
            message:
              'This admin is already a member of an organization with this email in the target workspace',
          });
        }
      }
      throw new RpcException({
        code: 'PROVISION_FAILED',
        message: 'Could not create the tenant organization membership',
      });
    }
  }
}

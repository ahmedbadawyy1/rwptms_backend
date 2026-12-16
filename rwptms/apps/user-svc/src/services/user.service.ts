import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { normalizePersonName } from '@rwptms/shared';
import { User } from '../entities/user.entity';
import { Organization } from '../entities/organization.entity';
import { UserStatus, type UserRole } from '@rwptms/shared';

export interface ListUsersFilters {
  role?: UserRole | string;
  status?: UserStatus | string;
  search?: string;
  teamId?: string;
}

export interface PaginationOptions {
  page?: number;
  limit?: number;
}

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Organization)
    private readonly orgRepo: Repository<Organization>,
  ) {}

  /** All active users in the org except one user (for provisioning 1:1 DM channels with existing members). */
  /**
   * Map each @mention label (single token) to at most one active user in the org.
   * Ambiguous matches return null.
   */
  async resolveMentionLabels(
    orgId: string,
    labels: string[],
  ): Promise<Record<string, string | null>> {
    const result: Record<string, string | null> = {};
    for (const label of labels) {
      const t = label.trim();
      if (!t) {
        result[label] = null;
        continue;
      }
      const lower = t.toLowerCase();
      const users = await this.userRepo
        .createQueryBuilder('u')
        .where('u.organization_id = :orgId', { orgId })
        .andWhere('u.status = :st', { st: UserStatus.ACTIVE })
        .andWhere(
          `(LOWER(TRIM(u.first_name)) = :l
            OR LOWER(TRIM(u.last_name)) = :l
            OR LOWER(CONCAT(TRIM(u.first_name), ' ', TRIM(u.last_name))) = :full
            OR LOWER(u.email) = :email)`,
          { l: lower, full: lower, email: lower },
        )
        .getMany();
      result[label] = users.length === 1 ? users[0].id : null;
    }
    return result;
  }

  async listActiveUserIdsInOrgExcluding(
    orgId: string,
    excludeUserId: string,
  ): Promise<string[]> {
    const rows = await this.userRepo.find({
      where: {
        organizationId: orgId,
        status: UserStatus.ACTIVE,
      },
      select: ['id'],
    });
    return rows.map((r) => r.id).filter((id) => id !== excludeUserId);
  }

  /** All active user ids in org (internal jobs: report cron, exports). */
  async listActiveUserIdsInOrg(orgId: string): Promise<string[]> {
    const rows = await this.userRepo.find({
      where: {
        organizationId: orgId,
        status: UserStatus.ACTIVE,
      },
      select: ['id'],
    });
    return rows.map((r) => r.id);
  }

  /**
   * Internal helper for cron jobs that need to email managers / admins.
   * Returns one row per active recipient with the fields the email service
   * needs (email, role, display name, timezone). No end-user JWT required.
   */
  async listOrgManagers(orgId: string): Promise<
    {
      id: string;
      email: string;
      firstName: string | null;
      lastName: string | null;
      role: string;
      timezone: string | null;
    }[]
  > {
    const rows = await this.userRepo
      .createQueryBuilder('u')
      .where('u.organization_id = :orgId', { orgId })
      .andWhere('u.status = :st', { st: UserStatus.ACTIVE })
      .andWhere('u.role IN (:...roles)', {
        roles: ['manager', 'org_admin', 'super_admin'],
      })
      .getMany();
    return rows
      .filter((u) => Boolean(u.email))
      .map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName ?? null,
        lastName: u.lastName ?? null,
        role: String(u.role ?? ''),
        timezone: u.timezone ?? null,
      }));
  }

  /**
   * Compact profile lookup for cron emails (no JWT). Returns null when
   * the user is missing or inactive so the caller can skip cleanly.
   */
  async lookupUserProfile(
    orgId: string,
    userId: string,
  ): Promise<
    | {
        id: string;
        email: string | null;
        firstName: string | null;
        lastName: string | null;
        role: string;
        timezone: string | null;
      }
    | null
  > {
    const u = await this.userRepo.findOne({
      where: { id: userId, organizationId: orgId, status: UserStatus.ACTIVE },
    });
    if (!u) return null;
    return {
      id: u.id,
      email: u.email ?? null,
      firstName: u.firstName ?? null,
      lastName: u.lastName ?? null,
      role: String(u.role ?? ''),
      timezone: u.timezone ?? null,
    };
  }

  async assertSameOrg(userId: string, orgId: string): Promise<void> {
    const user = await this.userRepo.findOne({
      where: { id: userId, organizationId: orgId },
    });
    if (!user) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'User does not belong to organization',
      });
    }
  }

  async listUsers(
    orgId: string,
    filters: ListUsersFilters,
    pagination: PaginationOptions,
  ): Promise<{
    data: User[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = Math.max(1, pagination.page ?? 1);
    const limit = Math.min(100, Math.max(1, pagination.limit ?? 20));
    const skip = (page - 1) * limit;

    const qb = this.userRepo
      .createQueryBuilder('user')
      .where('user.organization_id = :orgId', { orgId });

    if (filters.role) {
      qb.andWhere('user.role = :role', { role: filters.role });
    }
    if (filters.status) {
      qb.andWhere('user.status = :status', { status: filters.status });
    }
    if (filters.search?.trim()) {
      const q = `%${filters.search.trim()}%`;
      qb.andWhere(
        '(user.email ILIKE :q OR user.first_name ILIKE :q OR user.last_name ILIKE :q)',
        { q },
      );
    }
    if (filters.teamId) {
      qb.innerJoin(
        'team_members',
        'tm',
        'tm.user_id = user.id AND tm.team_id = :teamId',
        {
          teamId: filters.teamId,
        },
      );
    }

    const [data, total] = await qb
      .orderBy('user.createdAt', 'DESC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /** Active org members except the caller; for DM picker / name search (any org member). */
  async listOrgPeers(
    orgId: string,
    currentUserId: string,
    opts: { search?: string; limit?: number },
  ): Promise<
    Array<{
      id: string;
      firstName: string;
      lastName: string;
      email: string;
    }>
  > {
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const qb = this.userRepo
      .createQueryBuilder('user')
      .where('user.organization_id = :orgId', { orgId })
      .andWhere('user.status = :status', { status: UserStatus.ACTIVE })
      .andWhere('user.id != :currentUserId', { currentUserId });
    const q = opts.search?.trim();
    if (q) {
      const like = `%${q}%`;
      qb.andWhere(
        '(user.email ILIKE :like OR user.first_name ILIKE :like OR user.last_name ILIKE :like)',
        { like },
      );
    }
    qb
      .orderBy('user.firstName', 'ASC')
      .addOrderBy('user.lastName', 'ASC')
      .take(limit);
    const rows = await qb.getMany();
    return rows.map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
    }));
  }

  /** First + last name when present; otherwise email; used by report exports. */
  async resolveMemberDisplay(
    orgId: string,
    ids: string[],
  ): Promise<Record<string, { displayName: string; email: string | null }>> {
    if (ids.length === 0) return {};
    const uniq = [...new Set(ids)];
    const rows = await this.userRepo.find({
      where: { organizationId: orgId, id: In(uniq) },
      select: ['id', 'firstName', 'lastName', 'email'],
    });
    const out: Record<string, { displayName: string; email: string | null }> =
      {};
    for (const u of rows) {
      const fn = (u.firstName ?? '').trim();
      const ln = (u.lastName ?? '').trim();
      const combined = [fn, ln].filter(Boolean).join(' ').trim();
      const displayName =
        combined.length > 0 ? combined : (u.email ?? u.id);
      out[u.id] = { displayName, email: u.email };
    }
    return out;
  }

  async getUser(id: string, requestOrgId: string): Promise<User> {
    const user = await this.userRepo.findOne({
      where: { id, organizationId: requestOrgId },
    });
    if (!user) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'User not found' });
    }
    return user;
  }

  async updateUser(
    id: string,
    dto: Partial<
      Pick<
        User,
        | 'firstName'
        | 'lastName'
        | 'avatarUrl'
        | 'department'
        | 'jobTitle'
        | 'phone'
        | 'timezone'
        | 'role'
        | 'status'
      >
    >,
    requestOrgId: string,
  ): Promise<User> {
    const user = await this.getUser(id, requestOrgId);
    const oldRole = user.role;
    const patch = { ...dto };
    if (patch.firstName != null) {
      patch.firstName = normalizePersonName(patch.firstName);
    }
    if (patch.lastName != null) {
      patch.lastName = normalizePersonName(patch.lastName);
    }
    Object.assign(user, patch);
    const updated = await this.userRepo.save(user);
    return updated;
  }

  async deactivateUser(id: string, orgId: string): Promise<User> {
    const user = await this.getUser(id, orgId);
    user.status = 'inactive' as UserStatus;
    await this.userRepo.save(user);
    return user;
  }

  async activateUser(id: string, orgId: string): Promise<User> {
    const user = await this.getUser(id, orgId);
    user.status = 'active' as UserStatus;
    await this.userRepo.save(user);
    return user;
  }

  /**
   * Billable seats = active. Total = all statuses (invited, inactive, suspended included).
   */
  async getMemberCounts(orgId: string): Promise<{
    total: number;
    active: number;
    invited: number;
    inactive: number;
    suspended: number;
  }> {
    const rows = await this.userRepo
      .createQueryBuilder('user')
      .select('user.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('user.organization_id = :orgId', { orgId })
      .groupBy('user.status')
      .getRawMany<{ status: string; count: string }>();
    const out = {
      total: 0,
      active: 0,
      invited: 0,
      inactive: 0,
      suspended: 0,
    };
    for (const row of rows) {
      const n = Number(row.count) || 0;
      out.total += n;
      const key = row.status as keyof typeof out;
      if (key !== 'total' && key in out) {
        out[key] += n;
      }
    }
    return out;
  }
}

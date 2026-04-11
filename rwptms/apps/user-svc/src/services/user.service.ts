import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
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
      .orderBy('user.created_at', 'DESC')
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
      .orderBy('user.first_name', 'ASC')
      .addOrderBy('user.last_name', 'ASC')
      .take(limit);
    const rows = await qb.getMany();
    return rows.map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
    }));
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
    Object.assign(user, dto);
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
}

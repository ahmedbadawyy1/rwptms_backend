import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { User } from '../entities/user.entity';
import { Organization } from '../entities/organization.entity';
import type { UserRole, UserStatus } from '@rwptms/shared';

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

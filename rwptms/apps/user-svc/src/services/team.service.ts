import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Team } from '../entities/team.entity';
import { TeamMember } from '../entities/team-member.entity';

@Injectable()
export class TeamService {
  constructor(
    @InjectRepository(Team)
    private readonly teamRepo: Repository<Team>,
    @InjectRepository(TeamMember)
    private readonly teamMemberRepo: Repository<TeamMember>,
  ) {}

  async createTeam(
    orgId: string,
    dto: {
      name: string;
      description?: string;
      managerId?: string;
      creatorUserId: string;
      color?: string;
    },
  ): Promise<Team> {
    const team = this.teamRepo.create({
      organizationId: orgId,
      name: dto.name,
      description: dto.description ?? null,
      managerId: dto.managerId ?? null,
      color: dto.color ?? null,
    });
    const saved = await this.teamRepo.save(team);
    // Professional default: team creator is a member.
    await this.addMember(saved.id, dto.creatorUserId, orgId);
    // If manager is different from creator, also make manager a member.
    if (dto.managerId && dto.managerId !== dto.creatorUserId) {
      await this.addMember(saved.id, dto.managerId, orgId);
    }
    return saved;
  }

  async updateTeam(
    teamId: string,
    orgId: string,
    dto: Partial<{
      name: string;
      description: string;
      managerId: string;
      color: string;
    }>,
  ): Promise<Team> {
    const team = await this.teamRepo.findOne({
      where: { id: teamId, organizationId: orgId },
    });
    if (!team) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Team not found' });
    }
    Object.assign(team, dto);
    return this.teamRepo.save(team);
  }

  async deleteTeam(teamId: string, orgId: string): Promise<void> {
    const team = await this.teamRepo.findOne({
      where: { id: teamId, organizationId: orgId },
    });
    if (!team) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Team not found' });
    }
    await this.teamMemberRepo.delete({ teamId });
    await this.teamRepo.remove(team);
  }

  async addMember(
    teamId: string,
    userId: string,
    orgId: string,
  ): Promise<TeamMember> {
    const team = await this.teamRepo.findOne({
      where: { id: teamId, organizationId: orgId },
    });
    if (!team) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Team not found' });
    }
    const existing = await this.teamMemberRepo.findOne({
      where: { teamId, userId },
    });
    if (existing) {
      return existing;
    }
    const member = this.teamMemberRepo.create({ teamId, userId });
    return this.teamMemberRepo.save(member);
  }

  async removeMember(
    teamId: string,
    userId: string,
    orgId: string,
  ): Promise<void> {
    const team = await this.teamRepo.findOne({
      where: { id: teamId, organizationId: orgId },
    });
    if (!team) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Team not found' });
    }
    await this.teamMemberRepo.delete({ teamId, userId });
  }

  async listMemberUserIds(teamId: string): Promise<string[]> {
    const rows = await this.teamMemberRepo.find({
      where: { teamId },
      select: ['userId'],
    });
    return rows.map((r) => r.userId);
  }

  async listTeams(
    orgId: string,
    pagination: { page?: number; limit?: number },
  ): Promise<{
    data: Team[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = Math.max(1, pagination.page ?? 1);
    const limit = Math.min(100, Math.max(1, pagination.limit ?? 20));
    const skip = (page - 1) * limit;

    const [data, total] = await this.teamRepo.findAndCount({
      where: { organizationId: orgId },
      order: { createdAt: 'DESC' },
      skip,
      take: limit,
    });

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

  async getTeam(teamId: string, orgId: string): Promise<Team> {
    const team = await this.teamRepo.findOne({
      where: { id: teamId, organizationId: orgId },
    });
    if (!team) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Team not found' });
    }
    return team;
  }
}

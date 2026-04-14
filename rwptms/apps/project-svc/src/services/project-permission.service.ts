import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import type {
  ProjectCapability,
  ProjectCapabilityResource,
} from '@rwptms/shared';
import { Project } from '../entities/project.entity';
import { ProjectMember } from '../entities/project-member.entity';

type EffectiveRole = 'admin' | 'manager' | 'developer' | 'viewer';

@Injectable()
export class ProjectPermissionService {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectMember)
    private readonly projectMemberRepo: Repository<ProjectMember>,
  ) {}

  private normalizeMemberRole(raw: string | undefined): EffectiveRole {
    const r = (raw ?? '').toLowerCase();
    if (r === 'admin' || r === 'owner') return 'admin';
    if (r === 'manager') return 'manager';
    if (r === 'viewer') return 'viewer';
    if (r === 'developer' || r === 'contributor') return 'developer';
    return 'developer';
  }

  /**
   * Resolves effective §11 row: org admins → admin; org manager JWT → project manager;
   * else project_members.role.
   */
  async resolveEffectiveRole(
    userId: string,
    projectId: string,
    orgId: string,
    authRole?: string,
  ): Promise<{ role: EffectiveRole; orgElevated: boolean }> {
    const ar = (authRole ?? '').toLowerCase();
    if (ar === 'super_admin' || ar === 'org_admin') {
      return { role: 'admin', orgElevated: true };
    }

    const project = await this.projectRepo.findOne({
      where: { id: projectId, organizationId: orgId },
    });
    if (!project) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Project not found',
      });
    }

    if (ar === 'manager') {
      return { role: 'manager', orgElevated: false };
    }

    const member = await this.projectMemberRepo.findOne({
      where: { projectId, userId },
    });
    if (!member) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a project member',
      });
    }

    return {
      role: this.normalizeMemberRole(member.role),
      orgElevated: false,
    };
  }

  private isIssueStakeholder(
    userId: string,
    res?: ProjectCapabilityResource,
  ): boolean {
    if (!res) return false;
    const uid = userId;
    return (
      (res.issueAssigneeId != null && res.issueAssigneeId === uid) ||
      (res.issueReporterId != null && res.issueReporterId === uid) ||
      (res.issueCreatedBy != null && res.issueCreatedBy === uid)
    );
  }

  private roleHasCapability(
    role: EffectiveRole,
    orgElevated: boolean,
    capability: ProjectCapability,
    resource: ProjectCapabilityResource | undefined,
    userId: string,
  ): boolean {
    if (orgElevated) return true;

    const stakeholder = this.isIssueStakeholder(userId, resource);

    const byRole: Record<EffectiveRole, Set<ProjectCapability>> = {
      viewer: new Set([
        'comment:add',
        // view/reports implied by assertViewAccess
      ]),
      developer: new Set([
        'issue:create',
        'issue:edit_own',
        'issue:delete_own',
        'issue:transition',
        'comment:add',
        'time:log',
        'issue:reorder',
      ]),
      manager: new Set([
        'issue:create',
        'issue:edit_own',
        'issue:edit_any',
        'issue:delete_own',
        'issue:delete_any',
        'issue:transition',
        'comment:add',
        'time:log',
        'sprint:manage',
        'workflow:configure',
        'board:configure',
        'reports:export',
        'automation:manage',
        'members:manage',
        'issue:reorder',
      ]),
      admin: new Set([
        'issue:create',
        'issue:edit_own',
        'issue:edit_any',
        'issue:delete_own',
        'issue:delete_any',
        'issue:transition',
        'comment:add',
        'time:log',
        'sprint:manage',
        'workflow:configure',
        'board:configure',
        'reports:export',
        'automation:manage',
        'members:manage',
        'issue:reorder',
      ]),
    };

    const set = byRole[role];
    if (!set.has(capability)) return false;

    if (capability === 'issue:edit_own' || capability === 'issue:delete_own') {
      if (role === 'viewer') return false;
      if (role === 'developer' && !stakeholder) return false;
    }

    if (capability === 'issue:reorder') {
      return role !== 'viewer';
    }

    if (capability === 'issue:edit_any' || capability === 'issue:delete_any') {
      return role === 'manager' || role === 'admin';
    }

    return true;
  }

  async assertCapabilityAsync(
    userId: string,
    projectId: string,
    orgId: string,
    authRole: string | undefined,
    capability: ProjectCapability,
    resource?: ProjectCapabilityResource,
  ): Promise<void> {
    const { role, orgElevated } = await this.resolveEffectiveRole(
      userId,
      projectId,
      orgId,
      authRole,
    );

    const ok = this.roleHasCapability(
      role,
      orgElevated,
      capability,
      resource,
      userId,
    );
    if (!ok) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Insufficient permissions for this action',
      });
    }
  }
}

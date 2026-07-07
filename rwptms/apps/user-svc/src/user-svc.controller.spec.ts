import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UserSvcController } from './user-svc.controller';
import { User } from './entities/user.entity';
import { Organization } from './entities/organization.entity';
import { TeamMember } from './entities/team-member.entity';
import { UserService } from './services/user.service';
import { TeamService } from './services/team.service';
import { UserStatus, UserRole } from '@rwptms/shared';

jest.mock('@rwptms/shared', () => ({
  ...jest.requireActual('@rwptms/shared'),
  NATS_PATTERNS: {
    USER: {
      LIST_MEMBERSHIPS_FOR_AUTH_USER: 'user.list_memberships_for_auth_user',
      RESOLVE_AUTH_USER_ID: 'user.resolve_auth_user_id',
    },
    BILLING: { INCREMENT_SEATS: 'billing.increment_seats' },
  },
  UserStatus: {
    ACTIVE: 'active',
    INVITED: 'invited',
    SUSPENDED: 'suspended',
  },
  UserRole: {
    ORG_ADMIN: 'org_admin',
    MANAGER: 'manager',
    EMPLOYEE: 'employee',
  },
}));

describe('UserSvcController — memberships', () => {
  let controller: UserSvcController;
  let userRepo: { find: jest.Mock; findOne: jest.Mock };

  const orgA = {
    id: 'org-a',
    name: 'Acme',
    slug: 'acme',
    isActive: true,
  };
  const orgB = {
    id: 'org-b',
    name: 'Beta',
    slug: 'beta',
    isActive: true,
  };

  beforeEach(async () => {
    userRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UserSvcController],
      providers: [
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Organization), useValue: {} },
        { provide: getRepositoryToken(TeamMember), useValue: {} },
        {
          provide: UserService,
          useValue: {
            assertSameOrg: jest.fn(),
            getUser: jest.fn(),
            updateUser: jest.fn(),
            listActiveUserIdsInOrgExcluding: jest.fn(),
            resolveMentionLabels: jest.fn(),
          },
        },
        { provide: TeamService, useValue: {} },
        { provide: 'AUTH_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'AGENT_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
        { provide: 'BILLING_SERVICE', useValue: { emit: jest.fn() } },
      ],
    }).compile();

    controller = module.get<UserSvcController>(UserSvcController);
  });

  describe('listMembershipsForAuthUser', () => {
    it('returns all memberships for auth user', async () => {
      userRepo.find.mockResolvedValue([
        {
          id: 'user-a',
          authUserId: 'auth-1',
          organizationId: 'org-a',
          role: UserRole.ORG_ADMIN,
          status: UserStatus.ACTIVE,
          organization: orgA,
          createdAt: new Date('2024-01-01'),
        },
        {
          id: 'user-b',
          authUserId: 'auth-1',
          organizationId: 'org-b',
          role: UserRole.EMPLOYEE,
          status: UserStatus.INVITED,
          organization: orgB,
          createdAt: new Date('2024-02-01'),
        },
      ]);

      const result = await controller.listMembershipsForAuthUser({
        authUserId: 'auth-1',
      });

      expect(result.memberships).toHaveLength(2);
      expect(result.memberships[0]).toMatchObject({
        orgId: 'org-a',
        slug: 'acme',
        userId: 'user-a',
        authUserId: 'auth-1',
      });
      expect(userRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: [{ authUserId: 'auth-1' }, { id: 'auth-1' }],
        }),
      );
    });

    it('filters to login-eligible active memberships only', async () => {
      userRepo.find.mockResolvedValue([
        {
          id: 'user-a',
          authUserId: 'auth-1',
          organizationId: 'org-a',
          role: UserRole.ORG_ADMIN,
          status: UserStatus.ACTIVE,
          organization: orgA,
          createdAt: new Date('2024-01-01'),
        },
        {
          id: 'user-b',
          authUserId: 'auth-1',
          organizationId: 'org-b',
          role: UserRole.EMPLOYEE,
          status: UserStatus.INVITED,
          organization: orgB,
          createdAt: new Date('2024-02-01'),
        },
      ]);

      const result = await controller.listMembershipsForAuthUser({
        authUserId: 'auth-1',
        loginEligible: true,
      });

      expect(result.memberships).toHaveLength(1);
      expect(result.memberships[0]?.orgId).toBe('org-a');
    });
  });

  describe('resolveAuthUserId', () => {
    it('returns auth_user_id from membership row', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'user-a',
        authUserId: 'auth-1',
      });

      const result = await controller.resolveAuthUserId({
        membershipUserId: 'user-a',
      });

      expect(result).toEqual({ authUserId: 'auth-1' });
    });

    it('falls back to membership id when auth_user_id missing', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'legacy-user',
        authUserId: null,
      });

      const result = await controller.resolveAuthUserId({
        membershipUserId: 'legacy-user',
      });

      expect(result).toEqual({ authUserId: 'legacy-user' });
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { TimeSvcController } from './time-svc.controller';
import {
  AttendanceDispute,
  AttendanceDisputeAudit,
  HolidayCalendar,
  LeaveRequest,
  LocationPolicy,
  SessionReconciliationLog,
  Shift,
  ShiftAssignment,
  TaskSession,
  WorkModePolicy,
  WorkSession,
  WorkSessionBreak,
} from './entities';
import { TimezoneService } from './services/timezone.service';
import { SessionMetricsService } from './services/session-metrics.service';
import { WorkforcePolicyService } from './services/workforce-policy.service';

describe('TimeSvcController', () => {
  let controller: TimeSvcController;

  const mockRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    update: jest.fn(),
    create: jest.fn((x) => x),
    createQueryBuilder: jest.fn(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getRawOne: jest.fn().mockResolvedValue({ total: '0' }),
    })),
  };
  const mockEventClient = { emit: jest.fn() };
  const mockAgentClient = { send: jest.fn() };
  const mockUserClient = { send: jest.fn(() => of({ teamIds: [] })) };
  const mockDataSource = {
    transaction: jest.fn(async (_levelOrFn: unknown, fn?: unknown) => {
      const cb = (typeof _levelOrFn === 'function' ? _levelOrFn : fn) as (
        m: unknown,
      ) => Promise<unknown>;
      return cb({
        findOne: jest.fn(),
        save: jest.fn((row: unknown) => row),
        create: jest.fn((_t: unknown, x: unknown) => x),
        createQueryBuilder: jest.fn(() => ({
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 0 }),
        })),
      });
    }),
  };
  const mockWorkforcePolicy = {
    resolveShiftForDate: jest.fn(),
    resolveLocationPolicy: jest.fn(),
    resolveWorkModePolicy: jest.fn(),
    validateLocation: jest.fn(),
    getLeaveForDate: jest.fn(),
    getHolidayForDate: jest.fn(),
    buildShiftWindow: jest.fn(),
    getOrgDefault: jest.fn(),
    setOrgDefault: jest.fn(),
    clearOrgDefault: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAgentClient.send.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.AGENT.IS_ONLINE) {
        return of({ online: true });
      }
      return of({ activeSecs: 0, idleSecs: 0 });
    });
    mockUserClient.send.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.USER.GET_ORG) {
        return of({
          requireAgentForCheckin: false,
          autoCheckoutOnAgentStop: false,
        });
      }
      return of({ teamIds: [] });
    });
    mockWorkforcePolicy.resolveShiftForDate.mockResolvedValue(null);
    mockWorkforcePolicy.resolveLocationPolicy.mockResolvedValue(null);
    mockWorkforcePolicy.resolveWorkModePolicy.mockResolvedValue(null);
    mockWorkforcePolicy.validateLocation.mockReturnValue({
      status: 'not_required',
      distanceKm: null,
    });
    mockWorkforcePolicy.getLeaveForDate.mockResolvedValue(null);
    mockWorkforcePolicy.getHolidayForDate.mockResolvedValue(null);
    mockWorkforcePolicy.getOrgDefault.mockResolvedValue(null);
    mockWorkforcePolicy.clearOrgDefault.mockResolvedValue({ cleared: 0 });
    const app: TestingModule = await Test.createTestingModule({
      controllers: [TimeSvcController],
      providers: [
        TimezoneService,
        SessionMetricsService,
        { provide: getRepositoryToken(WorkSession), useValue: mockRepo },
        { provide: getRepositoryToken(WorkSessionBreak), useValue: mockRepo },
        { provide: getRepositoryToken(TaskSession), useValue: mockRepo },
        { provide: getRepositoryToken(Shift), useValue: mockRepo },
        { provide: getRepositoryToken(ShiftAssignment), useValue: mockRepo },
        { provide: getRepositoryToken(LocationPolicy), useValue: mockRepo },
        { provide: getRepositoryToken(LeaveRequest), useValue: mockRepo },
        { provide: getRepositoryToken(HolidayCalendar), useValue: mockRepo },
        { provide: getRepositoryToken(WorkModePolicy), useValue: mockRepo },
        { provide: getRepositoryToken(AttendanceDispute), useValue: mockRepo },
        {
          provide: getRepositoryToken(AttendanceDisputeAudit),
          useValue: mockRepo,
        },
        {
          provide: getRepositoryToken(SessionReconciliationLog),
          useValue: mockRepo,
        },
        { provide: DataSource, useValue: mockDataSource },
        { provide: 'EVENT_CLIENT', useValue: mockEventClient },
        { provide: 'AGENT_SERVICE', useValue: mockAgentClient },
        { provide: 'TASK_SERVICE', useValue: { send: jest.fn(() => of({})) } },
        { provide: 'USER_SERVICE', useValue: mockUserClient },
        { provide: WorkforcePolicyService, useValue: mockWorkforcePolicy },
      ],
    }).compile();

    controller = app.get<TimeSvcController>(TimeSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('rejects checkin when agent is required and not running', async () => {
    mockRepo.findOne.mockResolvedValueOnce(null);
    mockUserClient.send.mockImplementation(() =>
      of({ requireAgentForCheckin: true, autoCheckoutOnAgentStop: false }),
    );
    mockAgentClient.send.mockImplementation(() => of({ online: false }));

    try {
      await controller.checkin({
        userId: 'user-1',
        orgId: 'org-1',
        timezone: 'UTC',
      });
      throw new Error('expected AGENT_NOT_RUNNING');
    } catch (err) {
      expect(err).toBeInstanceOf(RpcException);
      expect((err as RpcException).getError()).toMatchObject({
        code: 'AGENT_NOT_RUNNING',
      });
    }
  });

  it('rejects checkin when location is out of range', async () => {
    mockRepo.findOne.mockResolvedValueOnce(null);
    mockWorkforcePolicy.resolveLocationPolicy.mockResolvedValueOnce({
      id: 'policy-1',
      enforceOnCheckin: true,
    });
    mockWorkforcePolicy.validateLocation.mockReturnValueOnce({
      status: 'rejected',
      distanceKm: 4,
    });

    await expect(
      controller.checkin({
        userId: 'user-1',
        orgId: 'org-1',
        timezone: 'UTC',
        lat: 30,
        lng: 31,
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('returns absent compliance summary when no sessions exist on a scheduled workday', async () => {
    mockRepo.find.mockResolvedValue([]);
    mockWorkforcePolicy.resolveShiftForDate.mockResolvedValueOnce({
      assignment: { id: 'asg_1' },
      shift: {
        id: 'shf_1',
        name: 'Day',
        startTime: '09:00',
        endTime: '17:00',
        timezone: 'UTC',
        expectedHours: '8',
        gracePeriodMins: 10,
        workdays: [1, 2, 3, 4, 5],
      },
      teamIds: [],
    });
    mockWorkforcePolicy.buildShiftWindow.mockReturnValueOnce({
      timezone: 'UTC',
      startUtc: new Date('2026-04-15T09:00:00.000Z'),
      endUtc: new Date('2026-04-15T17:00:00.000Z'),
      expectedShiftSecs: 28800,
      gracePeriodMins: 10,
      workdays: [1, 2, 3, 4, 5],
      isWorkday: true,
    });

    const summary = await controller.getComplianceSummary({
      userId: 'user-1',
      orgId: 'org-1',
      date: '2026-04-15',
      timezone: 'UTC',
    });

    expect(summary.attendanceStatus).toBe('absent');
    expect(summary.totalSecs).toBe(0);
  });

  it('returns off_day for users with no shift assignment on a non-working day', async () => {
    mockRepo.find.mockResolvedValue([]);
    mockWorkforcePolicy.resolveShiftForDate.mockResolvedValueOnce(null);

    const summary = await controller.getComplianceSummary({
      userId: 'user-2',
      orgId: 'org-1',
      date: '2026-04-15',
      timezone: 'UTC',
    });

    expect(summary.attendanceStatus).toBe('off_day');
    expect(summary.expectedShiftSecs).toBe(0);
  });

  it('getDefaultShift returns hasDefault=false when no org default exists', async () => {
    mockWorkforcePolicy.getOrgDefault.mockResolvedValueOnce(null);
    const res = await controller.getDefaultShift({
      userId: 'admin-1',
      orgId: 'org-1',
    });
    expect(res).toEqual({ hasDefault: false, assignment: null, shift: null });
  });

  it('getDefaultShift returns the active default when present', async () => {
    const assignment = {
      id: 'asg_1',
      organizationId: 'org-1',
      shiftId: 'shf_1',
      userId: null,
      teamId: null,
      isActive: true,
    };
    const shift = {
      id: 'shf_1',
      name: 'Default 09-17',
      startTime: '09:00',
      endTime: '17:00',
      workdays: [1, 2, 3, 4, 5],
    };
    mockWorkforcePolicy.getOrgDefault.mockResolvedValueOnce({
      assignment,
      shift,
    });
    const res = await controller.getDefaultShift({
      userId: 'admin-1',
      orgId: 'org-1',
    });
    expect(res).toMatchObject({ hasDefault: true });
    expect(res.assignment?.id).toBe('asg_1');
    expect(res.shift?.id).toBe('shf_1');
  });

  it('setDefaultShift rejects missing shiftId', async () => {
    await expect(
      controller.setDefaultShift({
        userId: 'admin-1',
        orgId: 'org-1',
        shiftId: '',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('setDefaultShift translates SHIFT_NOT_FOUND into NOT_FOUND', async () => {
    mockWorkforcePolicy.setOrgDefault.mockResolvedValueOnce({
      ok: false,
      code: 'SHIFT_NOT_FOUND',
    });
    await expect(
      controller.setDefaultShift({
        userId: 'admin-1',
        orgId: 'org-1',
        shiftId: 'shf_missing',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('setDefaultShift emits an audit.log event with old/new values on success', async () => {
    const previous = {
      assignment: {
        id: 'asg_old',
        organizationId: 'org-1',
        shiftId: 'shf_old',
        userId: null,
        teamId: null,
        isActive: true,
      },
      shift: {
        id: 'shf_old',
        name: 'Old',
        workdays: [1, 2, 3, 4, 5],
      },
    };
    const result = {
      ok: true as const,
      assignment: {
        id: 'asg_new',
        organizationId: 'org-1',
        shiftId: 'shf_new',
        userId: null,
        teamId: null,
        isActive: true,
      },
      shift: {
        id: 'shf_new',
        name: 'New',
        startTime: '09:00',
        endTime: '17:00',
        timezone: 'UTC',
        workdays: [0, 1, 2, 3, 4],
      },
      previousAssignmentId: 'asg_old',
    };
    mockWorkforcePolicy.getOrgDefault.mockResolvedValueOnce(previous);
    mockWorkforcePolicy.setOrgDefault.mockResolvedValueOnce(result);

    await controller.setDefaultShift({
      userId: 'admin-1',
      orgId: 'org-1',
      shiftId: 'shf_new',
    });

    expect(mockEventClient.emit).toHaveBeenCalledWith(
      'audit.log',
      expect.objectContaining({
        action: 'set_default_shift',
        resourceType: 'shift_assignment',
        resourceId: 'asg_new',
        oldValues: expect.objectContaining({ shiftId: 'shf_old' }),
        newValues: expect.objectContaining({
          shiftId: 'shf_new',
          workdays: [0, 1, 2, 3, 4],
        }),
      }),
    );
  });

  it('preserves employee reason and stores manager note on leave update', async () => {
    const leave = {
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      reason: 'Family emergency',
      managerNote: null,
      status: 'pending',
      dailyFraction: '1',
    };
    mockRepo.findOne.mockResolvedValueOnce(leave);
    mockRepo.save.mockImplementation((row: typeof leave) => Promise.resolve(row));

    const result = await controller.updateLeaveRequest({
      userId: 'manager-1',
      orgId: 'org-1',
      authRole: 'manager',
      id: 'leave-1',
      status: 'approved',
      managerNote: 'Approved — coverage arranged',
    });

    expect(result.reason).toBe('Family emergency');
    expect(result.managerNote).toBe('Approved — coverage arranged');
    expect(result.status).toBe('approved');
  });

  it('emits leave.request_created when an employee submits leave', async () => {
    const created = {
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      startDate: '2026-04-20',
      endDate: '2026-04-22',
      type: 'vacation',
      status: 'pending',
      reason: 'Family travel',
      dailyFraction: '1',
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
    };
    mockRepo.save.mockResolvedValueOnce(created);

    const result = await controller.createLeaveRequest({
      userId: 'employee-1',
      orgId: 'org-1',
      authRole: 'employee',
      startDate: '2026-04-20',
      endDate: '2026-04-22',
      type: 'vacation',
      reason: 'Family travel',
    });

    expect(result).toEqual(created);
    expect(mockEventClient.emit).toHaveBeenCalledWith(
      'leave.request_created',
      expect.objectContaining({
        leaveRequestId: 'leave-1',
        userId: 'employee-1',
        orgId: 'org-1',
        type: 'vacation',
      }),
    );
  });

  it('emits leave.request_reviewed when a manager approves leave', async () => {
    const leave = {
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      reason: 'Family emergency',
      managerNote: 'Approved',
      status: 'pending',
      type: 'vacation',
      startDate: '2026-04-20',
      endDate: '2026-04-22',
      dailyFraction: '1',
      approvedBy: null,
      approvedAt: null,
    };
    mockRepo.findOne.mockResolvedValueOnce(leave);
    mockRepo.save.mockImplementation((row: typeof leave) => Promise.resolve(row));

    await controller.updateLeaveRequest({
      userId: 'manager-1',
      orgId: 'org-1',
      authRole: 'manager',
      id: 'leave-1',
      status: 'approved',
      managerNote: 'Approved',
    });

    expect(mockEventClient.emit).toHaveBeenCalledWith(
      'leave.request_reviewed',
      expect.objectContaining({
        leaveRequestId: 'leave-1',
        userId: 'employee-1',
        orgId: 'org-1',
        status: 'approved',
        reviewedBy: 'manager-1',
      }),
    );
  });

  it('emits leave.request_deleted when a manager deletes an employee leave', async () => {
    const leave = {
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      type: 'vacation',
      startDate: '2026-04-20',
      endDate: '2026-04-22',
      reason: 'Family travel',
      status: 'pending',
    };
    mockRepo.findOne.mockResolvedValueOnce(leave);
    mockRepo.remove.mockResolvedValueOnce(undefined);

    await controller.deleteLeaveRequest({
      userId: 'manager-1',
      orgId: 'org-1',
      authRole: 'manager',
      id: 'leave-1',
    });

    expect(mockEventClient.emit).toHaveBeenCalledWith(
      'leave.request_deleted',
      expect.objectContaining({
        leaveRequestId: 'leave-1',
        userId: 'employee-1',
        deletedBy: 'manager-1',
      }),
    );
  });

  it('does not emit leave.request_deleted when employee deletes own leave', async () => {
    mockRepo.findOne.mockResolvedValueOnce({
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      status: 'pending',
    });
    mockRepo.remove.mockResolvedValueOnce(undefined);
    mockEventClient.emit.mockClear();

    await controller.deleteLeaveRequest({
      userId: 'employee-1',
      orgId: 'org-1',
      authRole: 'employee',
      id: 'leave-1',
    });

    expect(mockEventClient.emit).not.toHaveBeenCalledWith(
      'leave.request_deleted',
      expect.anything(),
    );
  });

  it('rejects overwriting leave reason on update', async () => {
    mockRepo.findOne.mockResolvedValueOnce({
      id: 'leave-1',
      organizationId: 'org-1',
      userId: 'employee-1',
      reason: 'Family emergency',
      status: 'pending',
    });

    await expect(
      controller.updateLeaveRequest({
        userId: 'manager-1',
        orgId: 'org-1',
        authRole: 'manager',
        id: 'leave-1',
        reason: 'Manager changed this',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('getActiveSessionsBulk returns one map entry per user', async () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        {
          id: 'sess-1',
          userId: 'user-1',
          organizationId: 'org-1',
          status: 'active',
          checkedInAt: new Date('2026-07-02T09:00:00.000Z'),
          date: '2026-07-02',
        },
      ]),
    };
    mockRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await controller.getActiveSessionsBulk({
      orgId: 'org-1',
      userIds: ['user-1', 'user-2'],
      timezone: 'UTC',
      date: '2026-07-02',
    });

    expect(result.sessions['user-1']).toMatchObject({ id: 'sess-1' });
    expect(result.sessions['user-2']).toBeNull();
    expect(qb.andWhere).toHaveBeenCalledWith(
      's.organizationId = :orgId',
      expect.objectContaining({ orgId: 'org-1' }),
    );
  });

  it('summaryTodayBulk returns summaries keyed by user id', async () => {
    jest.spyOn(controller as never, 'buildComplianceSummary').mockResolvedValue({
      date: '2026-07-02',
      timezone: 'UTC',
      shift: null,
      leave: null,
      holiday: null,
      locationPolicy: null,
      workModePolicy: null,
      sessionCount: 1,
      completedSessionCount: 1,
      totalSecs: 3600,
      activeSecs: 3000,
      idleSecs: 600,
      effectiveWorkSecs: 3600,
      effectiveActiveSecs: 3000,
      effectiveIdleSecs: 600,
      expectedShiftSecs: 28800,
      overtimeSecs: 0,
      idleOvertimeSecs: 0,
      netOvertimeSecs: 0,
      isLate: false,
      leftEarly: false,
      attendanceStatus: 'present',
      productivityPct: 83,
      policyAdjustedProductivityPct: 83,
      firstCheckIn: new Date(),
      lastCheckOut: new Date(),
      confidenceHints: {
        missingActivityData: false,
        incompleteSessionData: false,
        hadOfflineConflict: false,
      },
    });

    const result = await controller.summaryTodayBulk({
      orgId: 'org-1',
      userIds: ['user-1', 'user-2'],
      timezone: 'UTC',
    });

    expect(result.summaries['user-1'].totalSecs).toBe(3600);
    expect(result.summaries['user-2'].totalSecs).toBe(3600);
  });
});

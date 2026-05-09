import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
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
    mockAgentClient.send.mockReturnValue(of({ activeSecs: 0, idleSecs: 0 }));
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
        { provide: 'USER_SERVICE', useValue: mockUserClient },
        { provide: WorkforcePolicyService, useValue: mockWorkforcePolicy },
      ],
    }).compile();

    controller = app.get<TimeSvcController>(TimeSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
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
});

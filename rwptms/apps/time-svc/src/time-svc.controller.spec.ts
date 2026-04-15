import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import { TimeSvcController } from './time-svc.controller';
import {
  HolidayCalendar,
  LeaveRequest,
  LocationPolicy,
  Shift,
  ShiftAssignment,
  TaskSession,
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
  const mockWorkforcePolicy = {
    resolveShiftForDate: jest.fn(),
    resolveLocationPolicy: jest.fn(),
    validateLocation: jest.fn(),
    getLeaveForDate: jest.fn(),
    getHolidayForDate: jest.fn(),
    buildShiftWindow: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAgentClient.send.mockReturnValue(of({ activeSecs: 0, idleSecs: 0 }));
    mockWorkforcePolicy.resolveShiftForDate.mockResolvedValue(null);
    mockWorkforcePolicy.resolveLocationPolicy.mockResolvedValue(null);
    mockWorkforcePolicy.validateLocation.mockReturnValue({
      status: 'not_required',
      distanceKm: null,
    });
    mockWorkforcePolicy.getLeaveForDate.mockResolvedValue(null);
    mockWorkforcePolicy.getHolidayForDate.mockResolvedValue(null);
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
        { provide: 'EVENT_CLIENT', useValue: mockEventClient },
        { provide: 'AGENT_SERVICE', useValue: mockAgentClient },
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

  it('returns absent compliance summary when no sessions exist', async () => {
    mockRepo.find.mockResolvedValueOnce([]);

    const summary = await controller.getComplianceSummary({
      userId: 'user-1',
      orgId: 'org-1',
      date: '2026-04-15',
      timezone: 'UTC',
    });

    expect(summary.attendanceStatus).toBe('absent');
    expect(summary.totalSecs).toBe(0);
  });
});

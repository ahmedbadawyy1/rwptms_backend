import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { ReportGeneratorService } from './report-generator.service';
import { AppUsageSummary, ProductivityReport } from '../entities';

describe('ReportGeneratorService', () => {
  let service: ReportGeneratorService;

  const mockReportRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 'report-1', ...x })),
  };
  const mockUsageRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
  };
  const mockTimeClient = { send: jest.fn() };
  const mockAgentClient = { send: jest.fn() };
  const mockTaskClient = { send: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTimeClient.send.mockReturnValue(
      of({
        totalSecs: 28800,
        activeSecs: 21600,
        idleSecs: 7200,
        effectiveWorkSecs: 25200,
        effectiveActiveSecs: 19800,
        effectiveIdleSecs: 5400,
        expectedShiftSecs: 28800,
        overtimeSecs: 1800,
        netOvertimeSecs: 600,
        attendanceStatus: 'present',
        isLate: false,
        leftEarly: false,
      }),
    );
    mockAgentClient.send.mockImplementation((pattern: string) => {
      if (pattern === 'agent.get_app_usage') {
        return of([{ appName: 'VS Code', totalSecs: 18000 }]);
      }
      return of({ 'VS Code': 'productive' });
    });
    mockTaskClient.send.mockReturnValue(
      of({
        tasksStarted: 2,
        tasksCompleted: 1,
        tasksOverdue: 0,
        estimatedHours: 8,
        actualHours: 6,
        completedStoryPoints: 5,
        expectedStoryPoints: 8,
      }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportGeneratorService,
        { provide: getRepositoryToken(ProductivityReport), useValue: mockReportRepo },
        { provide: getRepositoryToken(AppUsageSummary), useValue: mockUsageRepo },
        { provide: 'TIME_SERVICE', useValue: mockTimeClient },
        { provide: 'AGENT_SERVICE', useValue: mockAgentClient },
        { provide: 'TASK_SERVICE', useValue: mockTaskClient },
      ],
    }).compile();

    service = module.get(ReportGeneratorService);
  });

  it('persists policy-adjusted productivity fields', async () => {
    const report = await service.generateDailyReport('user-1', 'org-1', '2026-04-15');

    expect(report.policyAdjustedProductivityScore).toBeDefined();
    expect(mockReportRepo.save).toHaveBeenCalled();
    expect(mockUsageRepo.save).toHaveBeenCalled();
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { KpiEvaluatorService } from './kpi-evaluator.service';
import { KpiAlert, KpiThreshold, ProductivityReport } from '../entities';

describe('KpiEvaluatorService', () => {
  let service: KpiEvaluatorService;

  const mockThresholdRepo = {
    find: jest.fn(),
  };
  const mockAlertRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 'alert-1', ...x })),
  };
  const mockEventClient = { emit: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockThresholdRepo.find.mockResolvedValue([
      {
        id: 'th-1',
        metricName: 'attendance_compliance_pct',
        warningThreshold: '90',
        criticalThreshold: '70',
        organizationId: 'org-1',
        isActive: true,
      },
    ]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KpiEvaluatorService,
        { provide: getRepositoryToken(KpiThreshold), useValue: mockThresholdRepo },
        { provide: getRepositoryToken(KpiAlert), useValue: mockAlertRepo },
        { provide: 'EVENT_CLIENT', useValue: mockEventClient },
      ],
    }).compile();

    service = module.get(KpiEvaluatorService);
  });

  it('triggers low-is-bad compliance metrics', async () => {
    await service.evaluateKpiThresholds(
      'user-1',
      'org-1',
      {
        totalWorkSecs: 0,
        idleSecs: 0,
        tasksOverdue: 0,
        distractingAppPct: '0',
        productivityPct: '55',
        policyAdjustedProductivityScore: '50',
        focusRatio: '0.3',
        attendanceStatus: 'absent',
      } as ProductivityReport,
    );

    expect(mockAlertRepo.save).toHaveBeenCalled();
    expect(mockEventClient.emit).toHaveBeenCalledWith(
      'kpi.alert_triggered',
      expect.objectContaining({
        orgId: 'org-1',
        threshold: 70,
      }),
    );
  });
});

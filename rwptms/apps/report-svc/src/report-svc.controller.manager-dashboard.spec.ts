import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { ReportSvcController } from './report-svc.controller';
import {
  ProductivityReport,
  AppUsageSummary,
  ProductivityTarget,
  KpiThreshold,
  KpiAlert,
  ReportExport,
} from './entities';
import { ReportGeneratorService } from './services/report-generator.service';
import { KpiEvaluatorService } from './services/kpi-evaluator.service';
import { ReportExportProcessor } from './services/report-export.processor';
import { ProductivityExportDataService } from './services/productivity-export-data.service';
import { OrgDailyDigestService } from './services/org-daily-digest.service';
import { ProjectReportsService } from './services/project-reports.service';
import { TimeIntelligenceService } from './services/time-intelligence.service';
import { NATS_PATTERNS } from '@rwptms/shared';
import { StandupSummary } from './entities';

describe('ReportSvcController managerDashboard', () => {
  let controller: ReportSvcController;
  const userSend = jest.fn();
  const timeSend = jest.fn();
  const reportFind = jest.fn().mockResolvedValue([]);
  const redisMget = jest.fn().mockResolvedValue([]);

  beforeEach(async () => {
    jest.clearAllMocks();
    const users = Array.from({ length: 50 }, (_, i) => ({
      id: `user-${i}`,
      firstName: 'U',
      lastName: String(i),
    }));
    userSend.mockReturnValue(of({ data: users }));
    timeSend.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.TIME.GET_ACTIVE_SESSIONS_BULK) {
        return of({ sessions: {} });
      }
      if (pattern === NATS_PATTERNS.TIME.SUMMARY_TODAY_BULK) {
        return of({ summaries: {} });
      }
      return of({});
    });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReportSvcController],
      providers: [
        { provide: getRepositoryToken(ProductivityReport), useValue: { find: reportFind } },
        { provide: getRepositoryToken(AppUsageSummary), useValue: {} },
        { provide: getRepositoryToken(ProductivityTarget), useValue: {} },
        { provide: getRepositoryToken(KpiThreshold), useValue: {} },
        { provide: getRepositoryToken(KpiAlert), useValue: {} },
        { provide: getRepositoryToken(ReportExport), useValue: {} },
        { provide: getRepositoryToken(StandupSummary), useValue: {} },
        { provide: ReportGeneratorService, useValue: {} },
        { provide: KpiEvaluatorService, useValue: {} },
        { provide: ReportExportProcessor, useValue: {} },
        { provide: ProductivityExportDataService, useValue: {} },
        { provide: OrgDailyDigestService, useValue: {} },
        { provide: ProjectReportsService, useValue: {} },
        {
          provide: TimeIntelligenceService,
          useValue: {
            getPrivacy: jest.fn().mockResolvedValue({
              organizationId: 'org-1',
              mode: 'full',
            }),
          },
        },
        { provide: 'TIME_SERVICE', useValue: { send: timeSend } },
        { provide: 'AGENT_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'TASK_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'USER_SERVICE', useValue: { send: userSend } },
        { provide: 'PROJECT_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
        { provide: 'REDIS', useValue: { mget: redisMget } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    controller = module.get(ReportSvcController);
  });

  it('uses O(1) NATS calls for 50 users', async () => {
    await controller.managerDashboard({
      userId: 'mgr-1',
      orgId: 'org-1',
      timezone: 'UTC',
    });
    expect(userSend).toHaveBeenCalledTimes(1);
    expect(timeSend).toHaveBeenCalledTimes(2);
    expect(redisMget).toHaveBeenCalledTimes(1);
    expect(reportFind).toHaveBeenCalledTimes(1);
    expect(userSend.mock.calls.length + timeSend.mock.calls.length).toBe(3);
  });

  it('marks checked-in users without heartbeat as agent stopped', async () => {
    userSend.mockReturnValue(
      of({ data: [{ id: 'user-0', firstName: 'A', lastName: 'B' }] }),
    );
    timeSend.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.TIME.GET_ACTIVE_SESSIONS_BULK) {
        return of({
          sessions: {
            'user-0': { status: 'active', checkedInAt: new Date('2026-08-12T08:00:00Z') },
          },
        });
      }
      if (pattern === NATS_PATTERNS.TIME.SUMMARY_TODAY_BULK) {
        return of({ summaries: {} });
      }
      return of({});
    });
    redisMget.mockResolvedValue([null]);

    const res = (await controller.managerDashboard({
      userId: 'mgr-1',
      orgId: 'org-1',
      timezone: 'UTC',
    })) as { employees: Array<Record<string, unknown>> };

    expect(res.employees[0].status).toBe('active');
    expect(res.employees[0].checkedIn).toBe(true);
    expect(res.employees[0].agentRunning).toBe(false);
    expect(res.employees[0].currentApp).toBeNull();
  });

  it('marks heartbeat without a work session as agent running and checked out', async () => {
    userSend.mockReturnValue(
      of({ data: [{ id: 'user-0', firstName: 'A', lastName: 'B' }] }),
    );
    timeSend.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.TIME.GET_ACTIVE_SESSIONS_BULK) {
        return of({ sessions: {} });
      }
      if (pattern === NATS_PATTERNS.TIME.SUMMARY_TODAY_BULK) {
        return of({ summaries: {} });
      }
      return of({});
    });
    redisMget.mockResolvedValue([
      JSON.stringify({ status: 'idle', app: 'RWPTMS Agent', ts: Date.now() }),
    ]);

    const res = (await controller.managerDashboard({
      userId: 'mgr-1',
      orgId: 'org-1',
      timezone: 'UTC',
    })) as { employees: Array<Record<string, unknown>> };

    expect(res.employees[0].status).toBe('offline');
    expect(res.employees[0].checkedIn).toBe(false);
    expect(res.employees[0].agentRunning).toBe(true);
    expect(res.employees[0].currentApp).toBe('RWPTMS Agent');
  });
});

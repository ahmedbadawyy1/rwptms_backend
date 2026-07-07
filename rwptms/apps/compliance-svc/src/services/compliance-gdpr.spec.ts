import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ConfigService } from '@nestjs/config';
import { ExportOrchestratorService } from './export-orchestrator.service';
import { DeleteSagaService } from './delete-saga.service';
import { ComplianceJob } from '../entities';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn().mockResolvedValue('https://example.com/download'),
}));

jest.mock('../utils/build-gdpr-export-zip', () => ({
  buildGdprExportZip: jest.fn().mockResolvedValue(Buffer.from('zip-bytes')),
}));

function mockClient(patternResult: Record<string, unknown>) {
  return {
    send: jest.fn((pattern: string) => of(patternResult[pattern] ?? { ok: true })),
  };
}

describe('Compliance GDPR orchestration', () => {
  const jobRepo = {
    save: jest.fn(async (j: ComplianceJob) => j),
    create: jest.fn((j: Partial<ComplianceJob>) => ({ id: 'job-1', ...j })),
    update: jest.fn(),
    findOne: jest.fn(async () => ({
      id: 'job-1',
      orgId: 'org-1',
      requestedByUserId: 'user-1',
      type: 'export',
      status: 'queued',
    })),
  };

  const s3 = {
    send: jest.fn().mockResolvedValue({ Contents: [] }),
  };

  it('fans out export to all service patterns', async () => {
    const userClient = mockClient({
      [NATS_PATTERNS.USER.EXPORT_ORG_DATA]: { users: [{ id: 'u1' }] },
      [NATS_PATTERNS.USER.GET_USER]: { id: 'user-1', email: 'admin@example.com' },
    });
    const projectClient = mockClient({
      [NATS_PATTERNS.PROJECT.EXPORT_ORG_DATA]: { projects: [] },
    });
    const taskClient = mockClient({
      [NATS_PATTERNS.TASK.EXPORT_ORG_DATA]: { issues: [] },
    });
    const generic = mockClient({});
    const notifClient = mockClient({});

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExportOrchestratorService,
        { provide: getRepositoryToken(ComplianceJob), useValue: jobRepo },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: 'PROJECT_SERVICE', useValue: projectClient },
        { provide: 'TASK_SERVICE', useValue: taskClient },
        { provide: 'TIME_SERVICE', useValue: generic },
        { provide: 'AGENT_SERVICE', useValue: generic },
        { provide: 'SCREENSHOT_SERVICE', useValue: generic },
        { provide: 'REPORT_SERVICE', useValue: generic },
        { provide: 'NOTIF_SERVICE', useValue: notifClient },
        { provide: 'ADMIN_SERVICE', useValue: generic },
        { provide: 'COMM_SERVICE', useValue: generic },
        { provide: 'NOTION_SERVICE', useValue: generic },
        { provide: 'SUPPORT_SERVICE', useValue: generic },
        { provide: 'MEETING_SERVICE', useValue: generic },
        { provide: 'BILLING_SERVICE', useValue: generic },
        { provide: 'AUTH_SERVICE', useValue: generic },
        { provide: 'PLATFORM_SERVICE', useValue: mockClient({}) },
        { provide: 'EXPORT_S3', useValue: s3 },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('rwptms-exports') },
        },
      ],
    }).compile();

    const orchestrator = moduleRef.get(ExportOrchestratorService);
    await orchestrator.runExport('job-1', 'org-1');

    expect(userClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.USER.EXPORT_ORG_DATA,
      { orgId: 'org-1', callerService: 'compliance-svc' },
    );
    expect(projectClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.PROJECT.EXPORT_ORG_DATA,
      { orgId: 'org-1', callerService: 'compliance-svc' },
    );
    expect(notifClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.NOTIF.SEND_GDPR_EXPORT_READY,
      expect.objectContaining({
        email: 'admin@example.com',
        expiresInMinutes: 60,
      }),
    );
    expect(s3.send).toHaveBeenCalled();
    expect(jobRepo.update).toHaveBeenCalledWith(
      'job-1',
      expect.objectContaining({
        status: 'ready',
        result: expect.objectContaining({
          objectKey: expect.stringMatching(/bundle\.zip$/),
          format: 'zip',
        }),
      }),
    );
  });

  it('runs ordered delete saga steps', async () => {
    const userClient = {
      send: jest.fn((pattern: string) => {
        if (pattern === NATS_PATTERNS.USER.CHECK_LEGAL_HOLD) return of({ legalHold: false });
        if (pattern === NATS_PATTERNS.USER.UPDATE_ORG_STATUS) return of({ ok: true });
        if (pattern === NATS_PATTERNS.USER.DELETE_ORG_DATA) return of({ deleted: true });
        return of({ ok: true });
      }),
    };
    const billingClient = mockClient({
      [NATS_PATTERNS.BILLING.DELETE_ORG_DATA]: { deleted: true },
    });
    const taskClient = mockClient({
      [NATS_PATTERNS.TASK.DELETE_ORG_DATA]: { deleted: true },
    });
    const generic = mockClient({});

    jobRepo.findOne.mockImplementation(async () => ({
      id: 'job-del',
      orgId: 'org-1',
      type: 'delete',
      status: 'pending_approval',
    }));

    const moduleRef = await Test.createTestingModule({
      providers: [
        DeleteSagaService,
        { provide: getRepositoryToken(ComplianceJob), useValue: jobRepo },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: 'BILLING_SERVICE', useValue: billingClient },
        { provide: 'TASK_SERVICE', useValue: taskClient },
        { provide: 'PROJECT_SERVICE', useValue: generic },
        { provide: 'TIME_SERVICE', useValue: generic },
        { provide: 'COMM_SERVICE', useValue: generic },
        { provide: 'SCREENSHOT_SERVICE', useValue: generic },
        { provide: 'AGENT_SERVICE', useValue: generic },
        { provide: 'REPORT_SERVICE', useValue: generic },
        { provide: 'NOTIF_SERVICE', useValue: generic },
        { provide: 'ADMIN_SERVICE', useValue: generic },
        { provide: 'NOTION_SERVICE', useValue: generic },
        { provide: 'MEETING_SERVICE', useValue: generic },
        { provide: 'SUPPORT_SERVICE', useValue: generic },
        { provide: 'AUTH_SERVICE', useValue: generic },
        { provide: 'PLATFORM_SERVICE', useValue: mockClient({}) },
        { provide: 'EXPORT_S3', useValue: s3 },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('rwptms-exports') },
        },
      ],
    }).compile();

    const saga = moduleRef.get(DeleteSagaService);
    await saga.approveDelete('job-del', 'operator-1');

    expect(billingClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.BILLING.DELETE_ORG_DATA,
      { orgId: 'org-1', callerService: 'compliance-svc' },
    );
    expect(taskClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.TASK.DELETE_ORG_DATA,
      { orgId: 'org-1', callerService: 'compliance-svc' },
    );
    expect(userClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.USER.DELETE_ORG_DATA,
      { orgId: 'org-1', callerService: 'compliance-svc' },
    );
  });

  it('marks delete saga failed when a critical step errors', async () => {
    const userClient = {
      send: jest.fn((pattern: string) => {
        if (pattern === NATS_PATTERNS.USER.CHECK_LEGAL_HOLD) return of({ legalHold: false });
        if (pattern === NATS_PATTERNS.USER.UPDATE_ORG_STATUS) return of({ ok: true });
        if (pattern === NATS_PATTERNS.USER.DELETE_ORG_DATA) return of({ deleted: true });
        return of({ ok: true });
      }),
    };
    const billingClient = {
      send: jest.fn(() => {
        throw new Error('stripe cancel failed');
      }),
    };
    const generic = mockClient({});

    jobRepo.findOne.mockImplementation(async () => ({
      id: 'job-del-fail',
      orgId: 'org-1',
      type: 'delete',
      status: 'pending_approval',
    }));

    const moduleRef = await Test.createTestingModule({
      providers: [
        DeleteSagaService,
        { provide: getRepositoryToken(ComplianceJob), useValue: jobRepo },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: 'BILLING_SERVICE', useValue: billingClient },
        { provide: 'TASK_SERVICE', useValue: generic },
        { provide: 'PROJECT_SERVICE', useValue: generic },
        { provide: 'TIME_SERVICE', useValue: generic },
        { provide: 'COMM_SERVICE', useValue: generic },
        { provide: 'SCREENSHOT_SERVICE', useValue: generic },
        { provide: 'AGENT_SERVICE', useValue: generic },
        { provide: 'REPORT_SERVICE', useValue: generic },
        { provide: 'NOTIF_SERVICE', useValue: generic },
        { provide: 'ADMIN_SERVICE', useValue: generic },
        { provide: 'NOTION_SERVICE', useValue: generic },
        { provide: 'MEETING_SERVICE', useValue: generic },
        { provide: 'SUPPORT_SERVICE', useValue: generic },
        { provide: 'AUTH_SERVICE', useValue: generic },
        { provide: 'PLATFORM_SERVICE', useValue: mockClient({}) },
        { provide: 'EXPORT_S3', useValue: s3 },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('rwptms-exports') },
        },
      ],
    }).compile();

    const saga = moduleRef.get(DeleteSagaService);
    await saga.approveDelete('job-del-fail', 'operator-1');

    expect(jobRepo.update).toHaveBeenCalledWith(
      'job-del-fail',
      expect.objectContaining({
        status: 'failed',
        errorMessage: expect.stringContaining('billing'),
      }),
    );
  });
});

import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AdminSvcController } from '../admin-svc.controller';
import { AuditService } from './audit.service';
import { PolicyService } from './policy.service';
import { AgentVersion, AuditLog, MonitoringPolicy, PolicyAcknowledgement } from '../entities';

describe('Audit semantic integration', () => {
  it('persists rich audit events from NATS audit.log', async () => {
    const createLog = jest.fn().mockResolvedValue({ id: 'log-1' });
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminSvcController],
      providers: [
        {
          provide: AuditService,
          useValue: {
            createLog,
            queryLogs: jest.fn(),
            exportLogs: jest.fn(),
            getById: jest.fn(),
          },
        },
        {
          provide: PolicyService,
          useValue: {
            getPolicy: jest.fn(),
            updatePolicy: jest.fn(),
            listAcknowledgements: jest.fn(),
          },
        },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
        { provide: 'USER_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'BILLING_SERVICE', useValue: { send: jest.fn() } },
        { provide: 'AGENT_SERVICE', useValue: { send: jest.fn() } },
        { provide: getRepositoryToken(AgentVersion), useValue: { create: jest.fn(), save: jest.fn() } },
        { provide: getRepositoryToken(AuditLog), useValue: {} },
        { provide: getRepositoryToken(MonitoringPolicy), useValue: {} },
        { provide: getRepositoryToken(PolicyAcknowledgement), useValue: {} },
      ],
    }).compile();

    const controller = moduleRef.get(AdminSvcController);
    await controller.handleAuditLog({
      orgId: 'org-1',
      userId: 'user-1',
      action: 'gdpr.export_requested',
      resourceType: 'compliance',
      resourceId: 'job-1',
      newValues: { jobId: 'job-1' },
      ip: '127.0.0.1',
      requestId: 'req-1',
    });

    expect(createLog).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        action: 'gdpr.export_requested',
        resourceType: 'compliance',
        resourceId: 'job-1',
      }),
    );
  });
});

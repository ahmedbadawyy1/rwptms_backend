import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { TimeIntelligenceService } from './time-intelligence.service';
import { ProductivityPrivacySetting } from '../entities/productivity-privacy-setting.entity';

describe('TimeIntelligenceService', () => {
  let service: TimeIntelligenceService;
  const timeClient = { send: jest.fn() };
  const taskClient = { send: jest.fn() };
  const userClient = { send: jest.fn() };
  const projectClient = { send: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        TimeIntelligenceService,
        { provide: 'TIME_SERVICE', useValue: timeClient },
        { provide: 'TASK_SERVICE', useValue: taskClient },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: 'PROJECT_SERVICE', useValue: projectClient },
        {
          provide: getRepositoryToken(ProductivityPrivacySetting),
          useValue: { findOne: jest.fn(), save: jest.fn(), create: jest.fn() },
        },
      ],
    }).compile();
    service = module.get(TimeIntelligenceService);
  });

  it('rejects invalid date range for plannedVsActual', async () => {
    await expect(
      service.plannedVsActual({
        userId: 'u1',
        orgId: 'o1',
        from: '2025-12-10',
        to: '2025-12-01',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('allows org-wide plannedVsActual without projectId', async () => {
    taskClient.send.mockReturnValue(of({ items: [] }));
    timeClient.send.mockReturnValue(of({ entries: [], rates: [] }));
    const result = await service.plannedVsActual({
      userId: 'u1',
      orgId: 'o1',
      from: '2025-12-01',
      to: '2025-12-10',
    });
    expect(result.projectId).toBeNull();
    expect(result.items).toEqual([]);
  });

  it('maps billable amountCents and rateMissing', async () => {
    timeClient.send.mockReturnValue(
      of({
        entries: [
          {
            projectId: 'p1',
            userId: 'u1',
            seconds: 3600,
            billable: true,
          },
        ],
        rates: [
          {
            userId: 'u1',
            hourlyRateCents: 5000,
            currency: 'USD',
            effectiveFrom: '2020-01-01',
            effectiveTo: null,
          },
        ],
      }),
    );
    userClient.send.mockReturnValue(
      of({ u1: { displayName: 'Alice', email: 'a@x.com' } }),
    );
    projectClient.send.mockReturnValue(
      of({ p1: { id: 'p1', name: 'Proj', status: 'active' } }),
    );

    const result = await service.billableByProject({
      userId: 'u1',
      orgId: 'o1',
      authRole: 'manager',
      from: '2025-12-01',
      to: '2025-12-10',
    });

    expect(result.rows[0].amountCents).toBe(5000);
    expect(result.rows[0].rateMissing).toBe(false);
    expect(result.rows[0].projectName).toBe('Proj');
    expect(result.byProject[0].amountCents).toBe(5000);
  });

  it('marks rateMissing when no rate card', async () => {
    timeClient.send.mockReturnValue(
      of({
        entries: [
          {
            projectId: 'p1',
            userId: 'u1',
            seconds: 3600,
            billable: true,
          },
        ],
        rates: [],
      }),
    );
    userClient.send.mockReturnValue(of({}));
    projectClient.send.mockReturnValue(of({}));

    const result = await service.billableByProject({
      userId: 'u1',
      orgId: 'o1',
      authRole: 'org_admin',
      from: '2025-12-01',
      to: '2025-12-10',
    });

    expect(result.rows[0].amountCents).toBeNull();
    expect(result.rows[0].rateMissing).toBe(true);
  });

  it('propagates SERVICE_UNAVAILABLE when time-svc fails', async () => {
    taskClient.send.mockReturnValue(of({ items: [] }));
    timeClient.send.mockReturnValue(throwError(() => new Error('nats down')));

    await expect(
      service.plannedVsActual({
        userId: 'u1',
        orgId: 'o1',
        from: '2025-12-01',
        to: '2025-12-10',
      }),
    ).rejects.toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    });
  });
});
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SessionMetricsService } from './session-metrics.service';
import { WorkSessionBreak } from '../entities/work-session-break.entity';
import { TaskSession } from '../entities/task-session.entity';
import { TimezoneService } from './timezone.service';

describe('SessionMetricsService', () => {
  let service: SessionMetricsService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        SessionMetricsService,
        {
          provide: getRepositoryToken(WorkSessionBreak),
          useValue: { createQueryBuilder: jest.fn() },
        },
        {
          provide: getRepositoryToken(TaskSession),
          useValue: { createQueryBuilder: jest.fn() },
        },
        { provide: TimezoneService, useValue: { dayBounds: jest.fn() } },
      ],
    }).compile();
    service = module.get(SessionMetricsService);
  });

  it('returns null productivity when no active or idle time', () => {
    expect(service.computeProductivityPct(0, 0)).toBeNull();
  });

  it('returns 100% when all time is active', () => {
    expect(service.computeProductivityPct(120, 0)).toBe(100);
  });

  it('returns 50% for equal active and idle', () => {
    expect(service.computeProductivityPct(60, 60)).toBe(50);
  });
});
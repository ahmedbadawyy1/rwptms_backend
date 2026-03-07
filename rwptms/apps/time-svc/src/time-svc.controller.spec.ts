import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TimeSvcController } from './time-svc.controller';
import { WorkSession, WorkSessionBreak, TaskSession } from './entities';
import { TimezoneService } from './services/timezone.service';
import { SessionMetricsService } from './services/session-metrics.service';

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

  beforeEach(async () => {
    jest.clearAllMocks();
    const app: TestingModule = await Test.createTestingModule({
      controllers: [TimeSvcController],
      providers: [
        TimezoneService,
        SessionMetricsService,
        { provide: getRepositoryToken(WorkSession), useValue: mockRepo },
        { provide: getRepositoryToken(WorkSessionBreak), useValue: mockRepo },
        { provide: getRepositoryToken(TaskSession), useValue: mockRepo },
        { provide: 'EVENT_CLIENT', useValue: mockEventClient },
        { provide: 'AGENT_SERVICE', useValue: mockAgentClient },
      ],
    }).compile();

    controller = app.get<TimeSvcController>(TimeSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});

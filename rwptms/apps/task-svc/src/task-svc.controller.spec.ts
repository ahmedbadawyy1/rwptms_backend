import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { TaskSvcController } from './task-svc.controller';
import { TaskSvcService } from './task-svc.service';
import { TaskService } from './services/task.service';
import { TaskStateMachineService } from './services/task-state-machine.service';
import {
  Task,
  TaskComment,
  TaskDependency,
  TaskHistory,
  TaskAttachment,
} from './entities';

describe('TaskSvcController', () => {
  let controller: TaskSvcController;

  const mockRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    create: jest.fn((x) => x),
    createQueryBuilder: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ max: '0' }),
      getRawMany: jest.fn().mockResolvedValue([]),
      orderBy: jest.fn().mockReturnThis(),
    })),
    count: jest.fn().mockResolvedValue(0),
  };

  const mockDataSource = {
    transaction: jest.fn((fn) => fn({ getRepository: () => mockRepo })),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const app: TestingModule = await Test.createTestingModule({
      controllers: [TaskSvcController],
      providers: [
        TaskSvcService,
        TaskService,
        TaskStateMachineService,
        { provide: getDataSourceToken(), useValue: mockDataSource },
        { provide: getRepositoryToken(Task), useValue: mockRepo },
        { provide: getRepositoryToken(TaskComment), useValue: mockRepo },
        { provide: getRepositoryToken(TaskDependency), useValue: mockRepo },
        { provide: getRepositoryToken(TaskHistory), useValue: mockRepo },
        { provide: getRepositoryToken(TaskAttachment), useValue: mockRepo },
        {
          provide: 'PROJECT_SERVICE',
          useValue: { send: () => of({ columns: [] }) },
        },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
      ],
    }).compile();

    controller = app.get<TaskSvcController>(TaskSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});

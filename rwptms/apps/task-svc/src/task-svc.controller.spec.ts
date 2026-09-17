import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { of } from 'rxjs';
import { TaskSvcController } from './task-svc.controller';
import { TaskSvcService } from './task-svc.service';
import { TaskService } from './services/task.service';
import { IssueService } from './services/issue.service';
import { IssueActivityService } from './services/issue-activity.service';
import { TaskRecurrenceCron } from './task-recurrence.cron';
import {
  Issue,
  IssueComment,
  IssueLink,
  IssueStatusHistory,
  IssueAttachment,
  Worklog,
  IssueWatcher,
  WorklogPeriodLock,
} from './entities';

describe('TaskSvcController', () => {
  let controller: TaskSvcController;

  const mockRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    delete: jest.fn(),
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
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getCount: jest.fn().mockResolvedValue(0),
      clone: jest.fn().mockReturnThis(),
    })),
    count: jest.fn().mockResolvedValue(0),
  };

  const mockDataSource = {
    transaction: jest.fn((fn) => fn({ getRepository: () => mockRepo })),
  };

  const mockIssueService = {
    createIssue: jest.fn(),
    updateIssue: jest.fn(),
    transitionIssue: jest.fn(),
    toTaskLike: jest.fn((i: unknown) => i),
    assertIssueEditCap: jest.fn().mockResolvedValue(undefined),
    assertIssueDeleteCap: jest.fn().mockResolvedValue(undefined),
    assertTransitionAllowed: jest.fn().mockResolvedValue(undefined),
    emitTransitionSideEffects: jest.fn(),
    rankIssue: jest.fn(),
    logWork: jest.fn(),
    searchIssues: jest
      .fn()
      .mockResolvedValue({ issues: [], total: 0, page: 1, limit: 20 }),
    listEpicsForProject: jest.fn().mockResolvedValue([]),
    resolveSprintIncompleteIssues: jest
      .fn()
      .mockResolvedValue({ moved: 0 }),
  };

  const mockActivityService = {
    record: jest.fn().mockResolvedValue(undefined),
    listForIssue: jest
      .fn()
      .mockResolvedValue({ rows: [], total: 0 }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const app: TestingModule = await Test.createTestingModule({
      controllers: [TaskSvcController],
      providers: [
        TaskSvcService,
        {
          provide: TaskService,
          useValue: {
            assertProjectMembership: jest.fn().mockResolvedValue(undefined),
            findOneOrThrow: jest.fn(),
          },
        },
        { provide: IssueService, useValue: mockIssueService },
        { provide: IssueActivityService, useValue: mockActivityService },
        {
          provide: TaskRecurrenceCron,
          useValue: { spawnRecurringIssues: jest.fn() },
        },
        { provide: getDataSourceToken(), useValue: mockDataSource },
        { provide: getRepositoryToken(Issue), useValue: mockRepo },
        { provide: getRepositoryToken(IssueComment), useValue: mockRepo },
        { provide: getRepositoryToken(IssueLink), useValue: mockRepo },
        { provide: getRepositoryToken(IssueStatusHistory), useValue: mockRepo },
        { provide: getRepositoryToken(IssueAttachment), useValue: mockRepo },
        { provide: getRepositoryToken(Worklog), useValue: mockRepo },
        { provide: getRepositoryToken(WorklogPeriodLock), useValue: mockRepo },
        { provide: getRepositoryToken(IssueWatcher), useValue: mockRepo },
        {
          provide: 'PROJECT_SERVICE',
          useValue: {
            send: jest.fn((pattern: string) => {
              if (pattern.includes('check_capability')) return of({ ok: true });
              if (pattern.includes('get_workflow')) {
                return of({
                  workflow: {
                    version: 1,
                    transitions: {
                      backlog: ['todo', 'in_progress', 'cancelled'],
                      todo: ['in_progress', 'cancelled'],
                      in_progress: ['review', 'done', 'cancelled'],
                      review: ['in_progress', 'done', 'cancelled'],
                      done: ['in_progress'],
                      cancelled: [],
                    },
                  },
                });
              }
              return of({ columns: [] });
            }),
          },
        },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
        {
          provide: 'USER_SERVICE',
          useValue: { send: jest.fn(() => of({})) },
        },
      ],
    }).compile();

    controller = app.get<TaskSvcController>(TaskSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});

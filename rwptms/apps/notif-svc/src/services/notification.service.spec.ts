import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationService } from './notification.service';
import { Notification, NotificationPreference } from '../entities';

describe('NotificationService', () => {
  let service: NotificationService;
  const notifRepo = { count: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: getRepositoryToken(Notification),
          useValue: notifRepo,
        },
        {
          provide: getRepositoryToken(NotificationPreference),
          useValue: {},
        },
        { provide: 'EVENT_CLIENT', useValue: { emit: jest.fn() } },
      ],
    }).compile();
    service = module.get(NotificationService);
  });

  it('scopes unread count to user and org', async () => {
    notifRepo.count.mockResolvedValue(38);
    const n = await service.getUnreadCount('user-1', 'org-1');
    expect(n).toBe(38);
    expect(notifRepo.count).toHaveBeenCalledWith({
      where: { userId: 'user-1', organizationId: 'org-1', status: 'unread' },
    });
  });
});
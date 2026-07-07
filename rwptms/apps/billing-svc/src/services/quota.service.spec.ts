import { QuotaService } from './quota.service';
import { BillingService } from './billing.service';

describe('QuotaService', () => {
  const mockUsageRepo = {
    findOne: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
  };
  const mockAddonRepo = { find: jest.fn().mockResolvedValue([]) };
  const mockBillingService = {
    getEntitlements: jest.fn(),
    getSubscription: jest.fn(),
    getPlanFeaturePolicy: jest.fn().mockResolvedValue('block'),
    syncSeatsUsed: jest.fn(),
  };

  let service: QuotaService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new QuotaService(
      mockUsageRepo as never,
      mockAddonRepo as never,
      mockBillingService as unknown as BillingService,
      undefined,
      undefined,
      undefined,
    );
  });

  it('allows when limit is null', async () => {
    mockBillingService.getEntitlements.mockResolvedValue({
      seatsUsed: 1,
      seatsPurchased: 10,
      features: [],
    });
    mockBillingService.getSubscription.mockResolvedValue({ plan: { maxStorageGb: null } });
    jest.spyOn(service, 'getLimits').mockResolvedValue({ projects: null });
    jest.spyOn(service, 'getSnapshotUsed').mockResolvedValue(0);

    const result = await service.checkQuota('org-1', 'projects', 1);
    expect(result.allowed).toBe(true);
  });

  it('blocks when project limit reached', async () => {
    jest.spyOn(service, 'getLimits').mockResolvedValue({ projects: 3 });
    jest.spyOn(service, 'getSnapshotUsed').mockResolvedValue(3);

    const result = await service.checkQuota('org-1', 'projects', 1);
    expect(result.allowed).toBe(false);
    expect(result.code).toBe('PROJECT_LIMIT_REACHED');
  });
});

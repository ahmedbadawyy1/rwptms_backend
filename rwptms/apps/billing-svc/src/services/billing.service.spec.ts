import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { BillingService } from './billing.service';
import {
  Feature,
  Plan,
  PlanFeature,
  PlanPricing,
  PlanOffer,
  OrgSubscription,
  OrgFeatureOverride,
  BillingEvent,
  OrgAddonPurchase,
} from '../entities';

const makeRepo = () => ({
  findOne: jest.fn(),
  findOneOrFail: jest.fn(),
  find: jest.fn(),
  save: jest.fn(),
  create: jest.fn((dto: unknown) => dto),
  update: jest.fn(),
  delete: jest.fn(),
  increment: jest.fn(),
  decrement: jest.fn(),
});

describe('BillingService', () => {
  let service: BillingService;
  let subRepo: ReturnType<typeof makeRepo>;
  let planRepo: ReturnType<typeof makeRepo>;
  let featureRepo: ReturnType<typeof makeRepo>;
  let planFeatureRepo: ReturnType<typeof makeRepo>;
  let planPricingRepo: ReturnType<typeof makeRepo>;
  let planOfferRepo: ReturnType<typeof makeRepo>;
  let overrideRepo: ReturnType<typeof makeRepo>;
  let billingEventRepo: ReturnType<typeof makeRepo>;
  let addonRepo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    subRepo = makeRepo();
    planRepo = makeRepo();
    featureRepo = makeRepo();
    planFeatureRepo = makeRepo();
    planPricingRepo = makeRepo();
    planOfferRepo = makeRepo();
    overrideRepo = makeRepo();
    billingEventRepo = makeRepo();
    addonRepo = makeRepo();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('cloud_saas') } },
        { provide: getRepositoryToken(Feature), useValue: featureRepo },
        { provide: getRepositoryToken(Plan), useValue: planRepo },
        { provide: getRepositoryToken(PlanFeature), useValue: planFeatureRepo },
        { provide: getRepositoryToken(PlanPricing), useValue: planPricingRepo },
        { provide: getRepositoryToken(PlanOffer), useValue: planOfferRepo },
        { provide: getRepositoryToken(OrgSubscription), useValue: subRepo },
        { provide: getRepositoryToken(OrgFeatureOverride), useValue: overrideRepo },
        { provide: getRepositoryToken(BillingEvent), useValue: billingEventRepo },
        { provide: getRepositoryToken(OrgAddonPurchase), useValue: addonRepo },
      ],
    }).compile();

    service = module.get<BillingService>(BillingService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ─── getEntitlements ─────────────────────────────────────────────────────

  describe('getEntitlements', () => {
    it('returns free fallback when org has no subscription', async () => {
      subRepo.findOne.mockResolvedValue(null);
      planRepo.findOne.mockResolvedValue({ id: 'plan-free', slug: 'free', maxUsers: 10, maxProjects: 3, maxStorageGb: 5 });
      planFeatureRepo.find.mockResolvedValue([
        { feature: { key: 'core.pm', isActive: true }, enabled: true, limitValue: null },
      ]);

      const result = await service.getEntitlements('org-1');

      expect(result.planSlug).toBe('free');
      expect(result.status).toBe('active');
      expect(result.features).toHaveLength(1);
      expect(result.features[0].key).toBe('core.pm');
      expect(result.currentPeriodStart).toBeInstanceOf(Date);
      expect(result.currentPeriodEnd).toBeInstanceOf(Date);
      expect(result.currentPeriodEnd!.getTime()).toBeGreaterThan(result.currentPeriodStart!.getTime());
    });

    it('merges plan features with org overrides', async () => {
      subRepo.findOne.mockResolvedValue({
        orgId: 'org-1',
        planId: 'plan-team',
        status: 'active',
        seatsPurchased: 10,
        seatsUsed: 3,
        billingInterval: 'monthly',
        pricePerSeat: '8.00',
        customPricePerSeat: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
        createdAt: new Date('2026-01-15T00:00:00.000Z'),
        plan: { slug: 'team', maxUsers: 50, maxProjects: null },
      });
      planFeatureRepo.find.mockResolvedValue([
        { feature: { key: 'core.pm', isActive: true }, enabled: true, limitValue: null },
        { feature: { key: 'monitor.agent', isActive: true }, enabled: false, limitValue: null },
      ]);
      overrideRepo.find.mockResolvedValue([
        { featureKey: 'monitor.agent', enabled: true, limitValue: null, expiresAt: null },
      ]);

      const result = await service.getEntitlements('org-1');

      expect(result.planSlug).toBe('team');
      const agentFeature = result.features.find((f) => f.key === 'monitor.agent');
      // Override should flip monitor.agent to enabled
      expect(agentFeature?.enabled).toBe(true);
      expect(result.currentPeriodEnd).toBeInstanceOf(Date);
      expect(result.currentPeriodStart).toBeInstanceOf(Date);
    });

    it('returns stored Stripe period dates when present', async () => {
      const periodStart = new Date('2026-07-01T00:00:00.000Z');
      const periodEnd = new Date('2026-08-01T00:00:00.000Z');
      subRepo.findOne.mockResolvedValue({
        orgId: 'org-1',
        planId: 'plan-team',
        status: 'active',
        seatsPurchased: 10,
        seatsUsed: 3,
        billingInterval: 'monthly',
        pricePerSeat: '8.00',
        customPricePerSeat: null,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt: null,
        createdAt: new Date('2026-01-15T00:00:00.000Z'),
        plan: { slug: 'team', maxUsers: 50, maxProjects: null, trialDays: 0 },
      });
      planFeatureRepo.find.mockResolvedValue([]);
      overrideRepo.find.mockResolvedValue([]);

      const result = await service.getEntitlements('org-1');

      expect(result.currentPeriodStart).toEqual(periodStart);
      expect(result.currentPeriodEnd).toEqual(periodEnd);
    });

    it('uses trialEndsAt as period end while trialing without Stripe period', async () => {
      const createdAt = new Date();
      createdAt.setUTCDate(createdAt.getUTCDate() - 5);
      createdAt.setUTCHours(0, 0, 0, 0);
      const trialEndsAt = new Date(createdAt.getTime() + 30 * 24 * 60 * 60 * 1000);
      subRepo.findOne.mockResolvedValue({
        orgId: 'org-1',
        planId: 'plan-enterprise',
        status: 'trialing',
        seatsPurchased: 10,
        seatsUsed: 1,
        billingInterval: 'monthly',
        pricePerSeat: '0.00',
        customPricePerSeat: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt,
        createdAt,
        plan: { slug: 'enterprise', maxUsers: null, maxProjects: null, trialDays: 30 },
      });
      planFeatureRepo.find.mockResolvedValue([]);
      overrideRepo.find.mockResolvedValue([]);

      const result = await service.getEntitlements('org-1');

      expect(result.status).toBe('trialing');
      expect(result.trialEndsAt).toEqual(trialEndsAt);
      expect(result.currentPeriodEnd).toEqual(trialEndsAt);
      expect(result.currentPeriodStart).toEqual(createdAt);
    });

    it('derives trialEndsAt from plan.trialDays when missing', async () => {
      const createdAt = new Date();
      createdAt.setUTCDate(createdAt.getUTCDate() - 2);
      createdAt.setUTCHours(0, 0, 0, 0);
      const expectedEnd = new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000);

      subRepo.findOne.mockResolvedValue({
        orgId: 'org-1',
        planId: 'plan-enterprise',
        status: 'trialing',
        seatsPurchased: 10,
        seatsUsed: 1,
        billingInterval: 'monthly',
        pricePerSeat: '0.00',
        customPricePerSeat: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
        createdAt,
        plan: { slug: 'enterprise', maxUsers: null, maxProjects: null, trialDays: 14 },
      });
      planFeatureRepo.find.mockResolvedValue([]);
      overrideRepo.find.mockResolvedValue([]);

      const result = await service.getEntitlements('org-1');

      expect(result.trialEndsAt).toEqual(expectedEnd);
      expect(result.currentPeriodEnd).toEqual(result.trialEndsAt);
    });

    it('returns false for checkFeature when subscription is canceled', async () => {
      jest.spyOn(service, 'getEntitlements').mockResolvedValue({
        orgId: 'org-1',
        planSlug: 'business',
        status: 'canceled',
        features: [{ key: 'monitor.agent', enabled: true, limitValue: null }],
        maxUsers: 100,
        maxProjects: null,
        maxStorageGb: null,
        seatsPurchased: 5,
        seatsUsed: 5,
        billingInterval: 'monthly',
        pricePerSeat: '16.00',
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
      });

      const result = await service.checkFeature('org-1', 'monitor.agent');
      expect(result).toBe(false);
    });
  });

  // ─── createFreeSubscription ──────────────────────────────────────────────

  describe('createFreeSubscription', () => {
    it('returns existing subscription when already present', async () => {
      const existing = { id: 'sub-1', orgId: 'org-1', status: 'active' };
      subRepo.findOne.mockResolvedValue(existing);

      const result = await service.createFreeSubscription('org-1', 'user@test.com');
      expect(result).toBe(existing);
      expect(subRepo.save).not.toHaveBeenCalled();
    });

    it('creates a free subscription when none exists', async () => {
      subRepo.findOne.mockResolvedValue(null);
      planRepo.findOne.mockResolvedValue({ id: 'plan-free', maxUsers: 10, isActive: true });
      const savedSub = { id: 'sub-new', orgId: 'org-1', status: 'active' };
      subRepo.save.mockResolvedValue(savedSub);

      const result = await service.createFreeSubscription('org-1', 'admin@acme.com');

      expect(subRepo.save).toHaveBeenCalled();
      expect(result).toBe(savedSub);
    });

    it('throws NOT_FOUND when free plan is missing', async () => {
      subRepo.findOne.mockResolvedValue(null);
      planRepo.findOne.mockResolvedValue(null);

      await expect(service.createFreeSubscription('org-1', 'x@x.com')).rejects.toThrow(RpcException);
    });
  });

  // ─── getSeatAvailability ─────────────────────────────────────────────────

  describe('getSeatAvailability', () => {
    it('returns available=true when seats not exhausted', async () => {
      subRepo.findOne.mockResolvedValue({ seatsUsed: 4, seatsPurchased: 10 });
      const result = await service.getSeatAvailability('org-1');
      expect(result).toEqual({ available: true, used: 4, purchased: 10 });
    });

    it('returns available=false when seats exhausted', async () => {
      subRepo.findOne.mockResolvedValue({ seatsUsed: 10, seatsPurchased: 10 });
      const result = await service.getSeatAvailability('org-1');
      expect(result.available).toBe(false);
    });

    it('returns unlimited when no subscription exists', async () => {
      subRepo.findOne.mockResolvedValue(null);
      const result = await service.getSeatAvailability('org-1');
      expect(result.available).toBe(true);
      expect(result.purchased).toBe(9999);
    });
  });

  // ─── validateCoupon ──────────────────────────────────────────────────────

  describe('validateCoupon', () => {
    it('returns null when coupon not found', async () => {
      planOfferRepo.findOne.mockResolvedValue(null);
      const result = await service.validateCoupon('BAD_CODE');
      expect(result).toBeNull();
    });

    it('returns null when offer is expired', async () => {
      planOfferRepo.findOne.mockResolvedValue({
        couponCode: 'EXPIRED10',
        isActive: true,
        validFrom: null,
        validUntil: new Date('2020-01-01'),
        maxRedemptions: null,
        redemptionsUsed: 0,
        plan: { slug: 'team' },
      });

      const result = await service.validateCoupon('EXPIRED10', 'team');
      expect(result).toBeNull();
    });

    it('returns offer when valid', async () => {
      const offer = {
        id: 'offer-1',
        couponCode: 'LAUNCH20',
        isActive: true,
        validFrom: null,
        validUntil: new Date(Date.now() + 86400000),
        maxRedemptions: null,
        redemptionsUsed: 0,
        plan: { slug: 'team' },
      };
      planOfferRepo.findOne.mockResolvedValue(offer);

      const result = await service.validateCoupon('LAUNCH20', 'team');
      expect(result).toBe(offer);
    });

    it('returns null when redemption limit reached', async () => {
      planOfferRepo.findOne.mockResolvedValue({
        couponCode: 'LIMITED5',
        isActive: true,
        validFrom: null,
        validUntil: null,
        maxRedemptions: 5,
        redemptionsUsed: 5,
        plan: { slug: 'business' },
      });

      const result = await service.validateCoupon('LIMITED5', 'business');
      expect(result).toBeNull();
    });
  });

  // ─── createPlan ──────────────────────────────────────────────────────────

  describe('createPlan', () => {
    it('throws CONFLICT when slug already exists', async () => {
      planRepo.findOne.mockResolvedValue({ id: 'existing', slug: 'team' });
      await expect(
        service.createPlan({ slug: 'team', name: 'Team Plan' }),
      ).rejects.toThrow(RpcException);
    });

    it('creates a new plan when slug is unique', async () => {
      planRepo.findOne.mockResolvedValue(null);
      const saved = { id: 'plan-new', slug: 'startup', name: 'Startup' };
      planRepo.save.mockResolvedValue(saved);

      const result = await service.createPlan({ slug: 'startup', name: 'Startup' });
      expect(result).toBe(saved);
    });
  });

  // ─── isStripeEventProcessed ──────────────────────────────────────────────

  describe('isStripeEventProcessed', () => {
    it('returns true when event exists', async () => {
      billingEventRepo.findOne.mockResolvedValue({ id: 'evt-1' });
      const result = await service.isStripeEventProcessed('evt_1234');
      expect(result).toBe(true);
    });

    it('returns false when event not found', async () => {
      billingEventRepo.findOne.mockResolvedValue(null);
      const result = await service.isStripeEventProcessed('evt_new');
      expect(result).toBe(false);
    });
  });
});

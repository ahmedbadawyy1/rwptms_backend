import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, FindOptionsWhere } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import {
  Feature,
  Plan,
  PlanFeature,
  PlanOffer,
  PlanPricing,
  OrgSubscription,
  OrgFeatureOverride,
  BillingEvent,
  OrgAddonPurchase,
} from '../entities';
import type { BillingInterval } from '../entities/plan-pricing.entity';
import type { SubscriptionStatus } from '../entities/org-subscription.entity';
import type { OfferType } from '../entities/plan-offer.entity';

export interface FeatureEntitlement {
  key: string;
  enabled: boolean;
  limitValue: number | null;
}

export interface OrgEntitlements {
  orgId: string;
  planSlug: string;
  status: SubscriptionStatus;
  features: FeatureEntitlement[];
  maxUsers: number | null;
  maxProjects: number | null;
  maxStorageGb: number | null;
  seatsPurchased: number;
  seatsUsed: number;
  billingInterval: BillingInterval;
  pricePerSeat: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  trialEndsAt: Date | null;
}

@Injectable()
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  private deploymentMode: string;

  constructor(
    @InjectRepository(Feature)
    private readonly featureRepo: Repository<Feature>,
    @InjectRepository(Plan)
    private readonly planRepo: Repository<Plan>,
    @InjectRepository(PlanFeature)
    private readonly planFeatureRepo: Repository<PlanFeature>,
    @InjectRepository(PlanPricing)
    private readonly planPricingRepo: Repository<PlanPricing>,
    @InjectRepository(PlanOffer)
    private readonly planOfferRepo: Repository<PlanOffer>,
    @InjectRepository(OrgSubscription)
    private readonly subscriptionRepo: Repository<OrgSubscription>,
    @InjectRepository(OrgFeatureOverride)
    private readonly overrideRepo: Repository<OrgFeatureOverride>,
    @InjectRepository(BillingEvent)
    private readonly billingEventRepo: Repository<BillingEvent>,
    @InjectRepository(OrgAddonPurchase)
    private readonly addonRepo: Repository<OrgAddonPurchase>,
    private readonly config: ConfigService,
  ) {
    this.deploymentMode = config.get('DEPLOYMENT_MODE') ?? 'cloud_saas';
  }

  async onModuleInit() {
    this.logger.log(`Billing service started (mode=${this.deploymentMode})`);
  }

  // ─── Entitlements ─────────────────────────────────────────────────────────

  /**
   * Resolve the current billing period for API responses.
   * Prefers Stripe/DB values; during an active trial without a Stripe period,
   * uses the trial window; otherwise falls back to calendar month / annual anniversary.
   */
  resolveBillingPeriod(opts: {
    currentPeriodStart?: Date | null;
    currentPeriodEnd?: Date | null;
    billingInterval?: BillingInterval | null;
    createdAt?: Date | null;
    trialEndsAt?: Date | null;
    status?: SubscriptionStatus | null;
    trialDays?: number | null;
  }): { currentPeriodStart: Date; currentPeriodEnd: Date } {
    if (opts.currentPeriodEnd) {
      const end = opts.currentPeriodEnd instanceof Date
        ? opts.currentPeriodEnd
        : new Date(opts.currentPeriodEnd);
      let start: Date;
      if (opts.currentPeriodStart) {
        start = opts.currentPeriodStart instanceof Date
          ? opts.currentPeriodStart
          : new Date(opts.currentPeriodStart);
      } else if (opts.billingInterval === 'annual') {
        start = new Date(end);
        start.setUTCFullYear(start.getUTCFullYear() - 1);
      } else {
        start = new Date(end);
        start.setUTCMonth(start.getUTCMonth() - 1);
      }
      return { currentPeriodStart: start, currentPeriodEnd: end };
    }

    const trialEndsAt = this.resolveTrialEndsAt(opts);
    const now = new Date();
    const onTrial =
      !!trialEndsAt &&
      trialEndsAt > now &&
      (opts.status === 'trialing' || (opts.trialDays ?? 0) > 0 || !!opts.trialEndsAt);

    if (onTrial && trialEndsAt) {
      const start = opts.createdAt
        ? new Date(opts.createdAt)
        : new Date(trialEndsAt.getTime() - (opts.trialDays ?? 0) * 24 * 60 * 60 * 1000);
      return { currentPeriodStart: start, currentPeriodEnd: trialEndsAt };
    }

    if (opts.billingInterval === 'annual') {
      const anchor = opts.createdAt ? new Date(opts.createdAt) : now;
      let start = new Date(
        Date.UTC(now.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()),
      );
      if (start > now) {
        start = new Date(
          Date.UTC(now.getUTCFullYear() - 1, anchor.getUTCMonth(), anchor.getUTCDate()),
        );
      }
      const end = new Date(
        Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()),
      );
      return { currentPeriodStart: start, currentPeriodEnd: end };
    }

    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { currentPeriodStart: start, currentPeriodEnd: end };
  }

  /** Prefer stored trialEndsAt; else derive from plan.trialDays + createdAt while trialing. */
  resolveTrialEndsAt(opts: {
    trialEndsAt?: Date | null;
    createdAt?: Date | null;
    trialDays?: number | null;
    status?: SubscriptionStatus | null;
  }): Date | null {
    if (opts.trialEndsAt) {
      return opts.trialEndsAt instanceof Date
        ? opts.trialEndsAt
        : new Date(opts.trialEndsAt);
    }
    const days = opts.trialDays ?? 0;
    if (days <= 0) return null;
    if (opts.status && opts.status !== 'trialing') return null;
    const start = opts.createdAt ? new Date(opts.createdAt) : new Date();
    return new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
  }

  async getEntitlements(orgId: string): Promise<OrgEntitlements> {
    const sub = await this.subscriptionRepo.findOne({
      where: { orgId },
      relations: ['plan'],
    });

    if (!sub) {
      // Org has no subscription — return free plan entitlements
      return this.buildFreeFallback(orgId);
    }

    const planFeatures = await this.planFeatureRepo.find({
      where: { planId: sub.planId, enabled: true },
      relations: ['feature'],
    });

    const overrides = await this.overrideRepo.find({ where: { orgId } });
    const now = new Date();
    const activeOverrides = overrides.filter(
      (o) => !o.expiresAt || o.expiresAt > now,
    );

    const featureMap = new Map<string, FeatureEntitlement>();
    for (const pf of planFeatures) {
      if (pf.feature?.isActive) {
        featureMap.set(pf.feature.key, {
          key: pf.feature.key,
          enabled: pf.enabled,
          limitValue: pf.limitValue,
        });
      }
    }
    for (const o of activeOverrides) {
      featureMap.set(o.featureKey, {
        key: o.featureKey,
        enabled: o.enabled,
        limitValue: o.limitValue,
      });
    }

    const trialEndsAt = this.resolveTrialEndsAt({
      trialEndsAt: sub.trialEndsAt,
      createdAt: sub.createdAt,
      trialDays: sub.plan?.trialDays ?? 0,
      status: sub.status,
    });

    const period = this.resolveBillingPeriod({
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      billingInterval: sub.billingInterval,
      createdAt: sub.createdAt,
      trialEndsAt,
      status: sub.status,
      trialDays: sub.plan?.trialDays ?? 0,
    });

    return {
      orgId,
      planSlug: sub.plan?.slug ?? 'free',
      status: sub.status,
      features: Array.from(featureMap.values()),
      maxUsers: sub.plan?.maxUsers ?? null,
      maxProjects: sub.plan?.maxProjects ?? null,
      maxStorageGb: sub.plan?.maxStorageGb ?? null,
      seatsPurchased: sub.seatsPurchased,
      seatsUsed: sub.seatsUsed,
      billingInterval: sub.billingInterval,
      pricePerSeat: sub.customPricePerSeat ?? sub.pricePerSeat,
      currentPeriodStart: period.currentPeriodStart,
      currentPeriodEnd: period.currentPeriodEnd,
      trialEndsAt,
    };
  }

  async checkFeature(orgId: string, featureKey: string): Promise<boolean> {
    const ent = await this.getEntitlements(orgId);
    if (ent.status === 'canceled' || ent.status === 'unpaid') return false;
    const f = ent.features.find((x) => x.key === featureKey);
    return f?.enabled === true;
  }

  private async buildFreeFallback(orgId: string): Promise<OrgEntitlements> {
    const freePlan = await this.planRepo.findOne({ where: { slug: 'free' } });
    const freeFeatures = freePlan
      ? await this.planFeatureRepo.find({
          where: { planId: freePlan.id, enabled: true },
          relations: ['feature'],
        })
      : [];

    const period = this.resolveBillingPeriod({ billingInterval: 'monthly' });

    return {
      orgId,
      planSlug: 'free',
      status: 'active',
      features: freeFeatures
        .filter((pf) => pf.feature?.isActive)
        .map((pf) => ({
          key: pf.feature.key,
          enabled: true,
          limitValue: pf.limitValue,
        })),
      maxUsers: freePlan?.maxUsers ?? 10,
      maxProjects: freePlan?.maxProjects ?? 3,
      maxStorageGb: freePlan?.maxStorageGb ?? 5,
      seatsPurchased: 10,
      seatsUsed: 1,
      billingInterval: 'monthly',
      pricePerSeat: '0.00',
      currentPeriodStart: period.currentPeriodStart,
      currentPeriodEnd: period.currentPeriodEnd,
      trialEndsAt: null,
    };
  }

  // ─── Subscription CRUD ────────────────────────────────────────────────────

  async createFreeSubscription(orgId: string, billingEmail: string): Promise<OrgSubscription> {
    const existing = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (existing) return existing;

    const freePlan = await this.planRepo.findOne({ where: { slug: 'free', isActive: true } });
    if (!freePlan) throw new RpcException({ code: 'NOT_FOUND', message: 'Free plan not found' });

    const period = this.resolveBillingPeriod({ billingInterval: 'monthly' });
    const trialDays = freePlan.trialDays ?? 0;
    const trialEndsAt =
      trialDays > 0
        ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
        : null;

    const sub = this.subscriptionRepo.create({
      orgId,
      planId: freePlan.id,
      billingInterval: 'monthly',
      pricePerSeat: '0.00',
      status: trialEndsAt ? 'trialing' : 'active',
      billingEmail,
      seatsPurchased: freePlan.maxUsers ?? 10,
      seatsUsed: 1,
      currentPeriodStart: period.currentPeriodStart,
      currentPeriodEnd: trialEndsAt ?? period.currentPeriodEnd,
      trialEndsAt,
    });

    return this.subscriptionRepo.save(sub);
  }

  async getSubscription(orgId: string): Promise<OrgSubscription | null> {
    return this.subscriptionRepo.findOne({
      where: { orgId },
      relations: ['plan'],
    });
  }

  async listAllSubscriptions(page = 1, limit = 50, status?: SubscriptionStatus) {
    const [items, total] = await this.subscriptionRepo.findAndCount({
      where: status ? { status } : {},
      relations: ['plan'],
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: items.map((sub) => ({
        orgId: sub.orgId,
        planSlug: sub.plan?.slug ?? null,
        planName: sub.plan?.name ?? null,
        status: sub.status,
        seatsPurchased: sub.seatsPurchased,
        seatsUsed: sub.seatsUsed,
        billingInterval: sub.billingInterval,
        pricePerSeat: sub.customPricePerSeat ?? sub.pricePerSeat,
        trialEndsAt: sub.trialEndsAt,
        currentPeriodEnd: sub.currentPeriodEnd,
        billingEmail: sub.billingEmail,
        createdAt: sub.createdAt,
      })),
      total,
      page,
      limit,
    };
  }

  async updateOrgSubscription(
    orgId: string,
    dto: {
      planId?: string;
      planSlug?: string;
      seatsPurchased?: number;
      customPricePerSeat?: string;
      status?: SubscriptionStatus;
      billingInterval?: BillingInterval;
    },
  ): Promise<OrgSubscription> {
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub) {
      throw new RpcException({ code: 'NOT_FOUND', message: `No subscription for org ${orgId}` });
    }

    const update: Partial<OrgSubscription> = {};
    if (dto.status !== undefined) update.status = dto.status;
    if (dto.billingInterval !== undefined) update.billingInterval = dto.billingInterval;
    if (dto.customPricePerSeat !== undefined) update.customPricePerSeat = dto.customPricePerSeat;
    if (dto.seatsPurchased != null) update.seatsPurchased = dto.seatsPurchased;

    if (dto.planSlug) {
      const plan = await this.planRepo.findOne({ where: { slug: dto.planSlug } });
      if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: `Plan not found: ${dto.planSlug}` });
      update.planId = plan.id;
      update.planVersion = plan.version ?? 1;
    } else if (dto.planId) {
      const plan = await this.planRepo.findOne({ where: { id: dto.planId } });
      if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: 'Plan not found' });
      update.planId = plan.id;
      update.planVersion = plan.version ?? 1;
    }

    await this.subscriptionRepo.update({ orgId }, update);
    return this.subscriptionRepo.findOneOrFail({
      where: { orgId },
      relations: ['plan'],
    });
  }

  async syncSeatsUsed(orgId: string, count: number): Promise<void> {
    await this.subscriptionRepo.update({ orgId }, { seatsUsed: count });
  }

  async getPlanFeaturePolicy(
    planId: string,
    featureKey: string,
  ): Promise<'block' | 'warn' | 'allow' | null> {
    const feature = await this.featureRepo.findOne({ where: { key: featureKey } });
    if (!feature) return null;
    const pf = await this.planFeatureRepo.findOne({
      where: { planId, featureId: feature.id },
    });
    return pf?.overagePolicy ?? 'block';
  }

  async scheduleDowngrade(orgId: string, planSlug: string): Promise<OrgSubscription> {
    const plan = await this.planRepo.findOne({ where: { slug: planSlug } });
    if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: `Plan not found: ${planSlug}` });
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub) throw new RpcException({ code: 'NOT_FOUND', message: 'No subscription' });

    await this.subscriptionRepo.update(
      { orgId },
      {
        pendingPlanId: plan.id,
        pendingPlanEffectiveAt: sub.currentPeriodEnd ?? new Date(),
      },
    );
    return this.subscriptionRepo.findOneOrFail({ where: { orgId }, relations: ['plan'] });
  }

  async listCoupons(page = 1, limit = 50, planId?: string) {
    const qb = this.planOfferRepo
      .createQueryBuilder('o')
      .leftJoinAndSelect('o.plan', 'plan')
      .where('o.coupon_code IS NOT NULL')
      .orderBy('o.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (planId) qb.andWhere('o.plan_id = :planId', { planId });

    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }

  async getCoupon(offerId: string) {
    const offer = await this.planOfferRepo.findOne({
      where: { id: offerId },
      relations: ['plan'],
    });
    if (!offer?.couponCode) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Coupon not found' });
    }
    return offer;
  }

  async listCouponOrgs(offerId: string, page = 1, limit = 50) {
    const offer = await this.planOfferRepo.findOne({ where: { id: offerId } });
    if (!offer?.couponCode) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Coupon not found' });
    }

    const [subs, total] = await this.subscriptionRepo.findAndCount({
      where: { appliedOfferId: offerId },
      relations: ['plan'],
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      coupon: {
        id: offer.id,
        couponCode: offer.couponCode,
        name: offer.name,
        redemptionsUsed: offer.redemptionsUsed,
        maxRedemptions: offer.maxRedemptions,
      },
      items: subs.map((sub) => ({
        orgId: sub.orgId,
        status: sub.status,
        planSlug: sub.plan?.slug ?? null,
        planName: sub.plan?.name ?? null,
        seatsPurchased: sub.seatsPurchased,
        seatsUsed: sub.seatsUsed,
        billingEmail: sub.billingEmail,
        subscribedAt: sub.createdAt,
      })),
      total,
      page,
      limit,
    };
  }

  async listPlanSubscribers(
    planId: string,
    page = 1,
    limit = 50,
    status?: SubscriptionStatus,
  ) {
    const plan = await this.planRepo.findOne({ where: { id: planId } });
    if (!plan) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Plan not found' });
    }

    const [subs, total] = await this.subscriptionRepo.findAndCount({
      where: status ? { planId, status } : { planId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      plan: {
        id: plan.id,
        slug: plan.slug,
        name: plan.name,
      },
      items: subs.map((sub) => ({
        orgId: sub.orgId,
        status: sub.status,
        seatsPurchased: sub.seatsPurchased,
        seatsUsed: sub.seatsUsed,
        billingInterval: sub.billingInterval,
        pricePerSeat: sub.customPricePerSeat ?? sub.pricePerSeat,
        billingEmail: sub.billingEmail,
        trialEndsAt: sub.trialEndsAt,
        currentPeriodEnd: sub.currentPeriodEnd,
        subscribedAt: sub.createdAt,
      })),
      total,
      page,
      limit,
    };
  }

  async createCoupon(dto: {
    couponCode: string;
    name: string;
    offerType?: OfferType;
    discountPercent?: string;
    durationMonths?: number;
    validFrom?: Date;
    validUntil?: Date;
    maxRedemptions?: number;
    planId?: string;
    planIds?: string[];
    orgId?: string;
    isPublic?: boolean;
  }) {
    const planId = dto.planId ?? dto.planIds?.[0];
    if (!planId) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'At least one planId is required' });
    }
    const offer = await this.createOffer(planId, {
      name: dto.name,
      offerType: dto.offerType ?? 'coupon_code',
      couponCode: dto.couponCode.toUpperCase(),
      discountPercent: dto.discountPercent,
      durationMonths: dto.durationMonths,
      validFrom: dto.validFrom,
      validUntil: dto.validUntil,
      maxRedemptions: dto.maxRedemptions,
      orgId: dto.orgId,
      isPublic: dto.isPublic ?? true,
    });
    return offer;
  }

  async updateCoupon(
    offerId: string,
    dto: {
      name?: string;
      description?: string;
      discountPercent?: string;
      durationMonths?: number;
      validFrom?: Date;
      validUntil?: Date;
      maxRedemptions?: number;
      isActive?: boolean;
      isPublic?: boolean;
    },
  ) {
    const offer = await this.planOfferRepo.findOne({ where: { id: offerId } });
    if (!offer?.couponCode) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Coupon not found' });
    }

    const update: Partial<PlanOffer> = {};
    if (dto.name !== undefined) update.name = dto.name;
    if (dto.description !== undefined) update.description = dto.description;
    if (dto.discountPercent !== undefined) update.discountPercent = dto.discountPercent;
    if (dto.durationMonths !== undefined) update.durationMonths = dto.durationMonths;
    if (dto.validFrom !== undefined) update.validFrom = dto.validFrom;
    if (dto.validUntil !== undefined) update.validUntil = dto.validUntil;
    if (dto.maxRedemptions !== undefined) update.maxRedemptions = dto.maxRedemptions;
    if (dto.isActive !== undefined) update.isActive = dto.isActive;
    if (dto.isPublic !== undefined) update.isPublic = dto.isPublic;

    await this.planOfferRepo.update(offerId, update);
    return this.planOfferRepo.findOneOrFail({
      where: { id: offerId },
      relations: ['plan'],
    });
  }

  async incrementCouponRedemption(couponCode: string, orgId: string): Promise<void> {
    const offer = await this.planOfferRepo.findOne({ where: { couponCode, isActive: true } });
    if (!offer) return;
    await this.planOfferRepo.increment({ id: offer.id }, 'redemptionsUsed', 1);
    await this.subscriptionRepo.update({ orgId }, { appliedOfferId: offer.id });
  }

  async purchaseAddon(orgId: string, metric: string, quantity: number, stripePaymentIntentId?: string) {
    await this.addonRepo.save(
      this.addonRepo.create({
        orgId,
        metric,
        quantityAdded: String(quantity),
        stripePaymentIntentId: stripePaymentIntentId ?? null,
      }),
    );
  }

  async updateSubscriptionStatus(
    orgId: string,
    status: SubscriptionStatus,
    extra?: Partial<OrgSubscription>,
  ): Promise<void> {
    await this.subscriptionRepo.update({ orgId }, { status, ...extra });
  }

  /**
   * Sync subscription status with the tenant's workspace lifecycle.
   * Deactivating an org pauses billing; reactivating resumes it. Canceled
   * subscriptions are left untouched so a deactivate/activate cycle cannot
   * silently resurrect a canceled plan.
   */
  async setSubscriptionActiveState(orgId: string, active: boolean): Promise<boolean> {
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub || sub.status === 'canceled') return false;
    const nextStatus: SubscriptionStatus = active ? 'active' : 'paused';
    if (sub.status === nextStatus) return false;
    await this.subscriptionRepo.update({ orgId }, { status: nextStatus });
    return true;
  }

  /**
   * Authoritative snapshot billing publishes so other services can project the
   * plan (single source of truth = billing).
   */
  async getSubscriptionSyncSnapshot(orgId: string): Promise<{
    orgId: string;
    planSlug: string | null;
    planName: string | null;
    status: SubscriptionStatus | null;
    seatsPurchased: number | null;
    maxUsers: number | null;
  } | null> {
    const sub = await this.subscriptionRepo.findOne({
      where: { orgId },
      relations: ['plan'],
    });
    if (!sub) return null;
    return {
      orgId,
      planSlug: sub.plan?.slug ?? null,
      planName: sub.plan?.name ?? null,
      status: sub.status,
      seatsPurchased: sub.seatsPurchased,
      maxUsers: sub.plan?.maxUsers ?? null,
    };
  }

  async getSeatAvailability(orgId: string): Promise<{ available: boolean; used: number; purchased: number }> {
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub) return { available: true, used: 0, purchased: 9999 };
    return {
      available: sub.seatsUsed < sub.seatsPurchased,
      used: sub.seatsUsed,
      purchased: sub.seatsPurchased,
    };
  }

  async incrementSeats(orgId: string): Promise<void> {
    await this.subscriptionRepo.increment({ orgId }, 'seatsUsed', 1);
  }

  async decrementSeats(orgId: string): Promise<void> {
    await this.subscriptionRepo.decrement({ orgId }, 'seatsUsed', 1);
  }

  // ─── Plan catalog ─────────────────────────────────────────────────────────

  async listPlans(publicOnly = true) {
    const where: FindOptionsWhere<Plan> = { isActive: true };
    if (publicOnly) where.isPublic = true;
    const plans = await this.planRepo.find({
      where,
      order: { sortOrder: 'ASC' },
      relations: ['pricings', 'planFeatures', 'planFeatures.feature', 'offers'],
    });
    return plans.map((p) => this.formatPlan(p));
  }

  async getPlan(idOrSlug: string) {
    const plan = await this.planRepo.findOne({
      where: idOrSlug.includes('-') && idOrSlug.length === 36
        ? { id: idOrSlug }
        : { slug: idOrSlug },
      relations: ['pricings', 'planFeatures', 'planFeatures.feature', 'offers'],
    });
    if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: `Plan not found: ${idOrSlug}` });
    return this.formatPlan(plan);
  }

  async createPlan(dto: {
    slug: string;
    name: string;
    description?: string;
    tagline?: string;
    maxUsers?: number;
    maxProjects?: number;
    maxStorageGb?: number;
    trialDays?: number;
    minSeats?: number;
    isPublic?: boolean;
    sortOrder?: number;
    deploymentType?: string;
  }) {
    const existing = await this.planRepo.findOne({ where: { slug: dto.slug } });
    if (existing) throw new RpcException({ code: 'CONFLICT', message: `Plan slug "${dto.slug}" already exists` });
    const plan = this.planRepo.create({ ...dto, isActive: true } as Parameters<typeof this.planRepo.create>[0]);
    return this.planRepo.save(plan);
  }

  async updatePlan(planId: string, dto: Partial<Plan>) {
    await this.planRepo.update(planId, dto);
    return this.planRepo.findOneOrFail({ where: { id: planId } });
  }

  async setPlanFeatures(
    planId: string,
    features: Array<{
      featureKey: string;
      enabled: boolean;
      limitValue?: number;
      limitUnit?: string;
      overagePolicy?: 'block' | 'warn' | 'allow';
    }>,
  ) {
    const plan = await this.planRepo.findOneOrFail({ where: { id: planId } });
    await this.planFeatureRepo.delete({ planId: plan.id });

    for (const f of features) {
      const feature = await this.featureRepo.findOne({ where: { key: f.featureKey } });
      if (!feature) continue;
      await this.planFeatureRepo.save(
        this.planFeatureRepo.create({
          planId: plan.id,
          featureId: feature.id,
          enabled: f.enabled,
          limitValue: f.limitValue ?? null,
          limitUnit: f.limitUnit ?? null,
          overagePolicy: f.overagePolicy ?? 'block',
        }),
      );
    }
  }

  async setPlanPricing(planId: string, pricing: Array<{ interval: BillingInterval; pricePerSeat: string; currency?: string }>) {
    for (const p of pricing) {
      const existing = await this.planPricingRepo.findOne({
        where: { planId, interval: p.interval, currency: p.currency ?? 'usd' },
      });
      if (existing) {
        await this.planPricingRepo.update(existing.id, {
          pricePerSeat: p.pricePerSeat,
          isActive: true,
        });
      } else {
        await this.planPricingRepo.save(
          this.planPricingRepo.create({
            planId,
            interval: p.interval,
            pricePerSeat: p.pricePerSeat,
            currency: p.currency ?? 'usd',
            isActive: true,
          }),
        );
      }
    }
  }

  // ─── Offers ───────────────────────────────────────────────────────────────

  async createOffer(planId: string, dto: {
    name: string;
    description?: string;
    offerType: OfferType;
    discountPercent?: string;
    discountAmount?: string;
    couponCode?: string;
    durationMonths?: number;
    trialDaysOverride?: number;
    validFrom?: Date;
    validUntil?: Date;
    maxRedemptions?: number;
    isPublic?: boolean;
    orgId?: string;
  }) {
    if (dto.couponCode) {
      const existing = await this.planOfferRepo.findOne({
        where: { couponCode: dto.couponCode },
      });
      if (existing) {
        throw new RpcException({
          code: 'CONFLICT',
          message: `Coupon code "${dto.couponCode}" already exists`,
        });
      }
    }
    const offer = this.planOfferRepo.create({ planId, ...dto, isActive: true });
    try {
      return await this.planOfferRepo.save(offer);
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw new RpcException({
          code: 'CONFLICT',
          message: `Coupon code "${dto.couponCode}" already exists`,
        });
      }
      throw err;
    }
  }

  async updateOffer(offerId: string, dto: Partial<PlanOffer>) {
    await this.planOfferRepo.update(offerId, dto);
    return this.planOfferRepo.findOneOrFail({ where: { id: offerId } });
  }

  async validateCoupon(couponCode: string, planSlug?: string): Promise<PlanOffer | null> {
    const now = new Date();
    const offer = await this.planOfferRepo.findOne({
      where: { couponCode, isActive: true },
      relations: ['plan'],
    });
    if (!offer) return null;
    if (offer.validFrom && offer.validFrom > now) return null;
    if (offer.validUntil && offer.validUntil < now) return null;
    if (offer.maxRedemptions && offer.redemptionsUsed >= offer.maxRedemptions) return null;
    if (planSlug && offer.plan?.slug !== planSlug) return null;
    return offer;
  }

  // ─── Feature list ─────────────────────────────────────────────────────────

  async listFeatures() {
    return this.featureRepo.find({ where: { isActive: true }, order: { sortOrder: 'ASC' } });
  }

  async createFeature(dto: {
    key: string;
    name: string;
    description?: string;
    category?: string;
    sortOrder?: number;
    meteringType?: string;
    defaultLimitUnit?: string;
    usageMetricKey?: string;
  }) {
    const existing = await this.featureRepo.findOne({ where: { key: dto.key } });
    if (existing) throw new RpcException({ code: 'CONFLICT', message: `Feature key "${dto.key}" already exists` });
    return this.featureRepo.save(
      this.featureRepo.create({
        ...dto,
        meteringType: (dto.meteringType as never) ?? 'boolean',
        defaultLimitUnit: (dto.defaultLimitUnit as never) ?? 'per_month',
        isActive: true,
      }),
    );
  }

  // ─── Org feature overrides ────────────────────────────────────────────────

  async upsertFeatureOverride(orgId: string, featureKey: string, enabled: boolean, limitValue?: number, expiresAt?: Date) {
    const existing = await this.overrideRepo.findOne({ where: { orgId, featureKey } });
    if (existing) {
      await this.overrideRepo.update(existing.id, { enabled, limitValue: limitValue ?? null, expiresAt: expiresAt ?? null });
    } else {
      await this.overrideRepo.save(this.overrideRepo.create({ orgId, featureKey, enabled, limitValue: limitValue ?? null, expiresAt: expiresAt ?? null }));
    }
  }

  async listFeatureOverrides(orgId: string) {
    return this.overrideRepo.find({ where: { orgId }, order: { createdAt: 'DESC' } });
  }

  async deleteFeatureOverride(orgId: string, featureKey: string) {
    await this.overrideRepo.delete({ orgId, featureKey });
    return { ok: true };
  }

  // ─── Billing events ───────────────────────────────────────────────────────

  async logBillingEvent(orgId: string | null, eventType: string, payload: Record<string, unknown>, stripeEventId?: string) {
    await this.billingEventRepo.save(
      this.billingEventRepo.create({
        orgId,
        eventType,
        payload,
        stripeEventId: stripeEventId ?? null,
        processedAt: new Date(),
      }),
    );
  }

  /**
   * Atomically claim a Stripe webhook event (insert-first idempotency).
   * Returns true if this delivery won the claim; false if already processed.
   */
  async tryClaimStripeEvent(
    stripeEventId: string,
    orgId: string | null,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      const rows: Array<{ id: string }> = await this.billingEventRepo.query(
        `INSERT INTO billing_events (id, org_id, event_type, payload, stripe_event_id, processed_at)
         VALUES (gen_random_uuid(), $1, $2, $3::jsonb, $4, NOW())
         ON CONFLICT (stripe_event_id) WHERE stripe_event_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [orgId, eventType, JSON.stringify(payload), stripeEventId],
      );
      return Array.isArray(rows) && rows.length > 0;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === '23505') return false;
      throw err;
    }
  }

  async isStripeEventProcessed(stripeEventId: string): Promise<boolean> {
    const existing = await this.billingEventRepo.findOne({ where: { stripeEventId } });
    return !!existing;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private formatPlan(plan: Plan) {
    return {
      id: plan.id,
      slug: plan.slug,
      name: plan.name,
      tagline: plan.tagline,
      maxUsers: plan.maxUsers,
      maxProjects: plan.maxProjects,
      trialDays: plan.trialDays,
      minSeats: plan.minSeats,
      isPublic: plan.isPublic,
      isActive: plan.isActive,
      deploymentType: plan.deploymentType,
      sortOrder: plan.sortOrder,
      stripeProductId: plan.stripeProductId,
      pricing: (plan.pricings ?? []).map((pp) => ({
        interval: pp.interval,
        pricePerSeat: pp.pricePerSeat,
        currency: pp.currency,
        stripePriceId: pp.stripePriceId,
        isActive: pp.isActive,
      })),
      features: (plan.planFeatures ?? [])
        .filter((pf) => pf.feature?.isActive)
        .map((pf) => ({
          key: pf.feature.key,
          name: pf.feature.name,
          category: pf.feature.category,
          enabled: pf.enabled,
          limitValue: pf.limitValue,
        })),
      offers: (plan.offers ?? [])
        .filter((o) => o.isActive && o.isPublic)
        .map((o) => ({
          id: o.id,
          name: o.name,
          offerType: o.offerType,
          discountPercent: o.discountPercent,
          couponCode: o.couponCode,
          durationMonths: o.durationMonths,
          validUntil: o.validUntil,
        })),
    };
  }
}

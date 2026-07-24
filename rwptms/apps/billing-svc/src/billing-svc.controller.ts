import { Controller, Inject, Logger } from '@nestjs/common';
import {
  ClientProxy,
  EventPattern,
  MessagePattern,
  Payload,
  RpcException,
} from '@nestjs/microservices';
import { BillingService } from './services/billing.service';
import { QuotaService } from './services/quota.service';
import { StripeService } from './services/stripe.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Plan } from './entities/plan.entity';
import { PlanPricing } from './entities/plan-pricing.entity';
import { PlanOffer } from './entities/plan-offer.entity';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';

@Controller()
export class BillingSvcController {
  private readonly logger = new Logger(BillingSvcController.name);

  constructor(
    private readonly billingService: BillingService,
    private readonly quotaService: QuotaService,
    private readonly stripeService: StripeService,
    @InjectRepository(Plan) private readonly planRepo: Repository<Plan>,
    @InjectRepository(PlanPricing) private readonly planPricingRepo: Repository<PlanPricing>,
    @InjectRepository(PlanOffer) private readonly planOfferRepo: Repository<PlanOffer>,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  /**
   * Publish the authoritative plan/seat snapshot so projections (e.g. the
   * legacy organizations.plan mirror in user-svc) stay in sync. Billing is the
   * single source of truth for a tenant's plan.
   */
  private async publishSubscriptionChanged(orgId: string): Promise<void> {
    try {
      const snapshot = await this.billingService.getSubscriptionSyncSnapshot(orgId);
      if (snapshot) {
        this.eventClient.emit('billing.subscription.changed', snapshot);
      }
    } catch (err) {
      this.logger.warn(`Failed to publish billing.subscription.changed for ${orgId}`, err);
    }
  }

  // ─── Org lifecycle sync ──────────────────────────────────────────────────

  /** Deactivating a tenant pauses its subscription (stops counting as active/billable). */
  @EventPattern('org.deactivated')
  async onOrgDeactivated(@Payload() payload: { orgId: string }) {
    if (!payload?.orgId) return;
    const changed = await this.billingService.setSubscriptionActiveState(payload.orgId, false);
    if (changed) {
      this.eventClient.emit('entitlements.invalidate', { orgId: payload.orgId });
    }
  }

  /** Reactivating a tenant resumes its subscription. */
  @EventPattern('org.activated')
  async onOrgActivated(@Payload() payload: { orgId: string }) {
    if (!payload?.orgId) return;
    const changed = await this.billingService.setSubscriptionActiveState(payload.orgId, true);
    if (changed) {
      this.eventClient.emit('entitlements.invalidate', { orgId: payload.orgId });
    }
  }

  // ─── Entitlements ────────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS)
  async getEntitlements(@Payload() payload: { orgId: string }) {
    return this.billingService.getEntitlements(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CHECK_FEATURE)
  async checkFeature(@Payload() payload: { orgId: string; featureKey: string }) {
    return { allowed: await this.billingService.checkFeature(payload.orgId, payload.featureKey) };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.GET_SEAT_AVAILABILITY)
  async getSeatAvailability(@Payload() payload: { orgId: string }) {
    return this.billingService.getSeatAvailability(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.INCREMENT_SEATS)
  async incrementSeats(@Payload() payload: { orgId: string }) {
    await this.billingService.incrementSeats(payload.orgId);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.DECREMENT_SEATS)
  async decrementSeats(@Payload() payload: { orgId: string }) {
    await this.billingService.decrementSeats(payload.orgId);
    return { ok: true };
  }

  // ─── Subscription lifecycle ──────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_FREE_SUBSCRIPTION)
  async createFreeSubscription(@Payload() payload: { orgId: string; billingEmail: string }) {
    const sub = await this.billingService.createFreeSubscription(payload.orgId, payload.billingEmail);
    await this.publishSubscriptionChanged(payload.orgId);
    return sub;
  }

  @MessagePattern(NATS_PATTERNS.BILLING.GET_SUBSCRIPTION)
  async getSubscription(@Payload() payload: { orgId: string }) {
    const sub = await this.billingService.getSubscription(payload.orgId);
    if (!sub) {
      return this.billingService.getEntitlements(payload.orgId);
    }
    return sub;
  }

  // ─── Stripe checkout ─────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_CHECKOUT_SESSION)
  async createCheckoutSession(
    @Payload()
    payload: {
      orgId: string;
      planSlug: string;
      seats: number;
      interval: 'monthly' | 'annual';
      couponCode?: string;
      billingEmail?: string;
      successUrl: string;
      cancelUrl: string;
    },
  ) {
    if (!this.stripeService.isEnabled) {
      throw new RpcException({ code: 'STRIPE_DISABLED', message: 'Stripe not configured' });
    }
    const sub = await this.billingService.getSubscription(payload.orgId);
    const url = await this.stripeService.createCheckoutSession({
      ...payload,
      stripeCustomerId: sub?.stripeCustomerId ?? undefined,
      billingEmail: payload.billingEmail ?? sub?.billingEmail ?? undefined,
    });
    return { url };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_PORTAL_SESSION)
  async createPortalSession(@Payload() payload: { orgId: string; returnUrl: string }) {
    if (!this.stripeService.isEnabled) {
      throw new RpcException({ code: 'STRIPE_DISABLED', message: 'Stripe not configured' });
    }
    const sub = await this.billingService.getSubscription(payload.orgId);
    if (!sub?.stripeCustomerId) {
      throw new RpcException({ code: 'NO_STRIPE_CUSTOMER', message: 'No Stripe customer for this org' });
    }
    const url = await this.stripeService.createPortalSession(sub.stripeCustomerId, payload.returnUrl);
    return { url };
  }

  // ─── Plan catalog ─────────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_PLANS)
  async listPlans(@Payload() payload: { publicOnly?: boolean }) {
    return this.billingService.listPlans(payload.publicOnly !== false);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.GET_PLAN)
  async getPlan(@Payload() payload: { idOrSlug: string }) {
    return this.billingService.getPlan(payload.idOrSlug);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_PLAN)
  async createPlan(@Payload() payload: Parameters<BillingService['createPlan']>[0]) {
    return this.billingService.createPlan(payload);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.UPDATE_PLAN)
  async updatePlan(@Payload() payload: { planId: string } & Partial<Plan>) {
    const { planId, ...rest } = payload;
    return this.billingService.updatePlan(planId, rest);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.SET_PLAN_FEATURES)
  async setPlanFeatures(
    @Payload() payload: { planId: string; features: Array<{ featureKey: string; enabled: boolean; limitValue?: number }> },
  ) {
    await this.billingService.setPlanFeatures(payload.planId, payload.features);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.SET_PLAN_PRICING)
  async setPlanPricing(
    @Payload() payload: { planId: string; pricing: Array<{ interval: 'monthly' | 'annual'; pricePerSeat: string; currency?: string }> },
  ) {
    await this.billingService.setPlanPricing(payload.planId, payload.pricing);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.PUBLISH_PLAN)
  async publishPlan(@Payload() payload: { planId: string }) {
    const plan = await this.planRepo.findOne({
      where: { id: payload.planId },
      relations: ['pricings'],
    });
    if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: 'Plan not found' });
    await this.stripeService.publishPlan(plan, plan.pricings ?? []);
    return { ok: true };
  }

  // ─── Offers ───────────────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_OFFER)
  async createOffer(@Payload() payload: { planId: string } & Parameters<BillingService['createOffer']>[1]) {
    const { planId, ...dto } = payload;
    const offer = await this.billingService.createOffer(planId, dto);
    if (this.stripeService.isEnabled) {
      await this.stripeService.publishOffer(offer);
    }
    return offer;
  }

  @MessagePattern(NATS_PATTERNS.BILLING.UPDATE_OFFER)
  async updateOffer(@Payload() payload: { offerId: string } & Partial<PlanOffer>) {
    const { offerId, ...dto } = payload;
    return this.billingService.updateOffer(offerId, dto);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.VALIDATE_COUPON)
  async validateCoupon(@Payload() payload: { couponCode: string; planSlug?: string }) {
    const offer = await this.billingService.validateCoupon(payload.couponCode, payload.planSlug);
    if (!offer) return { valid: false, offer: null };
    return {
      valid: true,
      offer: {
        id: offer.id,
        name: offer.name,
        offerType: offer.offerType,
        discountPercent: offer.discountPercent,
        durationMonths: offer.durationMonths,
      },
    };
  }

  // ─── Features catalog ────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_FEATURES)
  async listFeatures() {
    return this.billingService.listFeatures();
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_FEATURE)
  async createFeature(@Payload() payload: Parameters<BillingService['createFeature']>[0]) {
    return this.billingService.createFeature(payload);
  }

  // ─── Org overrides ───────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.UPSERT_FEATURE_OVERRIDE)
  async upsertFeatureOverride(
    @Payload() payload: { orgId: string; featureKey: string; enabled: boolean; limitValue?: number; expiresAt?: string },
  ) {
    await this.billingService.upsertFeatureOverride(
      payload.orgId,
      payload.featureKey,
      payload.enabled,
      payload.limitValue,
      payload.expiresAt ? new Date(payload.expiresAt) : undefined,
    );
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_FEATURE_OVERRIDES)
  async listFeatureOverrides(@Payload() payload: { orgId: string }) {
    return this.billingService.listFeatureOverrides(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.DELETE_FEATURE_OVERRIDE)
  async deleteFeatureOverride(
    @Payload() payload: { orgId: string; featureKey: string },
  ) {
    return this.billingService.deleteFeatureOverride(payload.orgId, payload.featureKey);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.UPDATE_ORG_SUBSCRIPTION)
  async updateOrgSubscription(
    @Payload()
    payload: {
      orgId: string;
      planId?: string;
      seatsPurchased?: number;
      customPricePerSeat?: string;
      status?: string;
      billingInterval?: 'monthly' | 'annual';
    },
  ) {
    const { orgId, ...dto } = payload;
    const sub = await this.billingService.updateOrgSubscription(
      orgId,
      dto as Parameters<BillingService['updateOrgSubscription']>[1],
    );
    await this.publishSubscriptionChanged(orgId);
    this.eventClient.emit('entitlements.invalidate', { orgId });
    return sub;
  }

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_ALL_SUBSCRIPTIONS)
  async listAllSubscriptions(
    @Payload() payload: { page?: number; limit?: number; status?: string },
  ) {
    return this.billingService.listAllSubscriptions(
      payload.page ?? 1,
      payload.limit ?? 50,
      payload.status as Parameters<BillingService['listAllSubscriptions']>[2],
    );
  }

  // ─── Quota & usage ───────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.GET_USAGE)
  async getUsage(@Payload() payload: { orgId: string }) {
    return this.quotaService.getUsage(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CHECK_QUOTA)
  async checkQuota(
    @Payload() payload: { orgId: string; metric: string; delta?: number },
  ) {
    return this.quotaService.checkQuota(payload.orgId, payload.metric, payload.delta ?? 0);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.RECORD_USAGE)
  async recordUsage(
    @Payload() payload: { orgId: string; metric: string; delta: number },
  ) {
    await this.quotaService.recordUsage(payload.orgId, payload.metric, payload.delta);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.RECONCILE_ORG)
  async reconcileOrg(@Payload() payload: { orgId: string }) {
    await this.quotaService.reconcileOrg(payload.orgId);
    return { ok: true };
  }

  // ─── Coupons ─────────────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_COUPONS)
  async listCoupons(@Payload() payload: { page?: number; limit?: number; planId?: string }) {
    return this.billingService.listCoupons(payload.page ?? 1, payload.limit ?? 50, payload.planId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.GET_COUPON)
  async getCoupon(@Payload() payload: { offerId: string }) {
    return this.billingService.getCoupon(payload.offerId);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_COUPON_ORGS)
  async listCouponOrgs(
    @Payload() payload: { offerId: string; page?: number; limit?: number },
  ) {
    return this.billingService.listCouponOrgs(
      payload.offerId,
      payload.page ?? 1,
      payload.limit ?? 50,
    );
  }

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_PLAN_SUBSCRIBERS)
  async listPlanSubscribers(
    @Payload()
    payload: {
      planId: string;
      page?: number;
      limit?: number;
      status?: string;
    },
  ) {
    return this.billingService.listPlanSubscribers(
      payload.planId,
      payload.page ?? 1,
      payload.limit ?? 50,
      payload.status as Parameters<BillingService['listPlanSubscribers']>[3],
    );
  }

  @MessagePattern(NATS_PATTERNS.BILLING.CREATE_COUPON)
  async createCoupon(@Payload() payload: Parameters<BillingService['createCoupon']>[0]) {
    const offer = await this.billingService.createCoupon(payload);
    if (this.stripeService.isEnabled) {
      await this.stripeService.publishOffer(offer);
    }
    return offer;
  }

  @MessagePattern(NATS_PATTERNS.BILLING.UPDATE_COUPON)
  async updateCoupon(
    @Payload()
    payload: {
      offerId: string;
      name?: string;
      description?: string;
      discountPercent?: string;
      durationMonths?: number;
      validFrom?: string;
      validUntil?: string;
      maxRedemptions?: number;
      isActive?: boolean;
      isPublic?: boolean;
    },
  ) {
    const { offerId, validFrom, validUntil, ...rest } = payload;
    return this.billingService.updateCoupon(offerId, {
      ...rest,
      validFrom: validFrom ? new Date(validFrom) : undefined,
      validUntil: validUntil ? new Date(validUntil) : undefined,
    });
  }

  @MessagePattern(NATS_PATTERNS.BILLING.INCREMENT_COUPON_REDEMPTION)
  async incrementCouponRedemption(
    @Payload() payload: { couponCode: string; orgId: string },
  ) {
    await this.billingService.incrementCouponRedemption(payload.couponCode, payload.orgId);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.LIST_INVOICES)
  async listInvoices(@Payload() payload: { orgId: string; limit?: number }): Promise<{
    items: Array<{
      id: string;
      number: string | null;
      status: string | null;
      amountDue: number;
      amountPaid: number;
      currency: string;
      created: Date | null;
      periodStart: Date | null;
      periodEnd: Date | null;
      pdfUrl: string | null;
      hostedUrl: string | null;
    }>;
    total: number;
  }> {
    if (!this.stripeService.isEnabled) {
      throw new RpcException({ code: 'STRIPE_DISABLED', message: 'Stripe not configured' });
    }
    return this.stripeService.listInvoices(payload.orgId, payload.limit ?? 24);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.SCHEDULE_DOWNGRADE)
  async scheduleDowngrade(@Payload() payload: { orgId: string; planSlug: string }) {
    return this.billingService.scheduleDowngrade(payload.orgId, payload.planSlug);
  }

  @MessagePattern(NATS_PATTERNS.BILLING.PURCHASE_ADDON)
  async purchaseAddon(
    @Payload() payload: { orgId: string; metric: string; quantity: number; stripePaymentIntentId?: string },
  ) {
    await this.billingService.purchaseAddon(
      payload.orgId,
      payload.metric,
      payload.quantity,
      payload.stripePaymentIntentId,
    );
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.GET_ANALYTICS)
  async getAnalytics() {
    const subs = await this.billingService.listAllSubscriptions(1, 10000);
    const byStatus: Record<string, number> = {};
    let mrr = 0;
    for (const s of subs.items) {
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
      if (s.status === 'active' || s.status === 'trialing') {
        const price = parseFloat(s.pricePerSeat ?? '0');
        mrr += price * (s.seatsPurchased ?? 1);
      }
    }
    return {
      totalSubscriptions: subs.total,
      byStatus,
      mrr: Math.round(mrr * 100) / 100,
      activeTenants: (byStatus.active ?? 0) + (byStatus.trialing ?? 0),
    };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const [subscription, entitlements, usage] = await Promise.all([
      this.billingService.getSubscription(payload.orgId),
      this.billingService.getEntitlements(payload.orgId),
      this.quotaService.getUsage(payload.orgId).catch(() => null),
    ]);
    return {
      subscription,
      entitlements,
      usage,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.BILLING.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    let stripeCanceled = false;
    let stripeSubscriptionId: string | undefined;
    if (this.stripeService.isEnabled) {
      const stripeResult = await this.stripeService
        .cancelOrgSubscription(payload.orgId)
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Stripe cancel failed';
          throw new RpcException({
            code: 'STRIPE_ERROR',
            message,
          });
        });
      stripeCanceled = stripeResult.stripeCanceled;
      stripeSubscriptionId = stripeResult.stripeSubscriptionId;
    }
    try {
      await this.billingService.updateOrgSubscription(payload.orgId, {
        status: 'canceled',
      });
    } catch (err) {
      const code =
        err instanceof RpcException
          ? (err.getError() as { code?: string })?.code
          : undefined;
      if (code !== 'NOT_FOUND') throw err;
    }
    return {
      deleted: true,
      orgId: payload.orgId,
      mode: 'cancel_subscription',
      stripeCanceled,
      stripeSubscriptionId,
    };
  }
}

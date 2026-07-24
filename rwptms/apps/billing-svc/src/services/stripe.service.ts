import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Plan } from '../entities/plan.entity';
import { PlanPricing } from '../entities/plan-pricing.entity';
import { PlanOffer } from '../entities/plan-offer.entity';
import { OrgSubscription } from '../entities/org-subscription.entity';

@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private readonly stripe: Stripe | null = null;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Plan)
    private readonly planRepo: Repository<Plan>,
    @InjectRepository(PlanPricing)
    private readonly planPricingRepo: Repository<PlanPricing>,
    @InjectRepository(PlanOffer)
    private readonly planOfferRepo: Repository<PlanOffer>,
    @InjectRepository(OrgSubscription)
    private readonly subscriptionRepo: Repository<OrgSubscription>,
  ) {
    const key = config.get<string>('STRIPE_SECRET_KEY');
    if (key) {
      this.stripe = new Stripe(key, { apiVersion: '2026-06-24.dahlia' });
      this.logger.log('Stripe client initialized');
    } else {
      this.logger.warn('STRIPE_SECRET_KEY not set — Stripe features disabled');
    }
  }

  get client(): Stripe {
    if (!this.stripe) throw new RpcException({ code: 'STRIPE_DISABLED', message: 'Stripe is not configured (STRIPE_SECRET_KEY missing)' });
    return this.stripe;
  }

  get isEnabled(): boolean {
    return !!this.stripe;
  }

  /** Stripe API 2025-03-31+ moved subscription from Invoice.subscription to parent.subscription_details. */
  getSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
    const parent = invoice.parent;
    if (parent?.type !== 'subscription_details' || !parent.subscription_details) {
      return null;
    }
    const sub = parent.subscription_details.subscription;
    return typeof sub === 'string' ? sub : sub.id;
  }

  // ─── Plan publishing ───────────────────────────────────────────────────────

  async publishPlan(plan: Plan, pricings: PlanPricing[]): Promise<void> {
    if (!this.stripe) return;

    // Upsert Stripe product
    let productId = plan.stripeProductId;
    if (productId) {
      await this.stripe.products.update(productId, {
        name: plan.name,
        description: plan.tagline ?? plan.description ?? undefined,
        metadata: { planSlug: plan.slug },
      });
    } else {
      const product = await this.stripe.products.create({
        name: plan.name,
        description: plan.tagline ?? plan.description ?? undefined,
        metadata: { planSlug: plan.slug },
      });
      productId = product.id;
      await this.planRepo.update(plan.id, { stripeProductId: productId });
    }

    // Upsert prices
    for (const pricing of pricings) {
      const unitAmount = Math.round(parseFloat(pricing.pricePerSeat) * 100);
      if (pricing.stripePriceId) {
        // Archive old price if amount changed, create new
        const existingPrice = await this.stripe.prices.retrieve(pricing.stripePriceId);
        if (existingPrice.unit_amount !== unitAmount) {
          await this.stripe.prices.update(pricing.stripePriceId, { active: false });
          const newPrice = await this.stripe.prices.create({
            product: productId,
            unit_amount: unitAmount,
            currency: pricing.currency,
            recurring: {
              interval: pricing.interval === 'annual' ? 'year' : 'month',
              usage_type: 'licensed',
            },
            metadata: { planSlug: plan.slug, interval: pricing.interval },
          });
          await this.planPricingRepo.update(pricing.id, { stripePriceId: newPrice.id });
        }
      } else if (unitAmount > 0) {
        const newPrice = await this.stripe.prices.create({
          product: productId,
          unit_amount: unitAmount,
          currency: pricing.currency,
          recurring: {
            interval: pricing.interval === 'annual' ? 'year' : 'month',
            usage_type: 'licensed',
          },
          metadata: { planSlug: plan.slug, interval: pricing.interval },
        });
        await this.planPricingRepo.update(pricing.id, { stripePriceId: newPrice.id });
      }
    }

    this.logger.log(`Published plan "${plan.slug}" to Stripe`);
  }

  async publishOffer(offer: PlanOffer): Promise<void> {
    if (!this.stripe) return;
    if (offer.offerType === 'percent_off' || offer.offerType === 'coupon_code') {
      const percent = parseFloat(offer.discountPercent ?? '0');
      if (percent <= 0) return;

      if (offer.stripeCouponId) {
        // Stripe coupons are immutable; skip if already synced
        return;
      }

      const coupon = await this.stripe.coupons.create({
        name: offer.name,
        percent_off: percent,
        duration: offer.durationMonths ? 'repeating' : 'once',
        duration_in_months: offer.durationMonths ?? undefined,
        max_redemptions: offer.maxRedemptions ?? undefined,
        redeem_by: offer.validUntil ? Math.floor(offer.validUntil.getTime() / 1000) : undefined,
        metadata: { offerId: offer.id },
      });
      await this.planOfferRepo.update(offer.id, { stripeCouponId: coupon.id });
    }
  }

  // ─── Checkout ─────────────────────────────────────────────────────────────

  async createCheckoutSession(opts: {
    orgId: string;
    planSlug: string;
    seats: number;
    interval: 'monthly' | 'annual';
    couponCode?: string;
    billingEmail?: string;
    successUrl: string;
    cancelUrl: string;
    stripeCustomerId?: string;
  }): Promise<string> {
    const plan = await this.planRepo.findOne({ where: { slug: opts.planSlug } });
    if (!plan) throw new RpcException({ code: 'NOT_FOUND', message: `Plan "${opts.planSlug}" not found` });

    const minSeats = plan.minSeats ?? 1;
    if (opts.seats < minSeats) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Minimum ${minSeats} seats required for plan "${opts.planSlug}"`,
      });
    }

    const pricing = await this.planPricingRepo.findOne({
      where: { planId: plan.id, interval: opts.interval, currency: 'usd', isActive: true },
    });
    if (!pricing?.stripePriceId) throw new RpcException({ code: 'NOT_FOUND', message: `No Stripe price configured for ${opts.planSlug}/${opts.interval}` });

    let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
    if (opts.couponCode) {
      const offer = await this.planOfferRepo.findOne({
        where: { couponCode: opts.couponCode, isActive: true },
      });
      if (offer?.stripeCouponId) {
        discounts = [{ coupon: offer.stripeCouponId }];
      }
    }

    let customer = opts.stripeCustomerId;
    if (!customer && opts.billingEmail) {
      const created = await this.stripe!.customers.create({
        email: opts.billingEmail,
        metadata: { orgId: opts.orgId },
      });
      customer = created.id;
      await this.subscriptionRepo.update(
        { orgId: opts.orgId },
        { stripeCustomerId: customer, billingEmail: opts.billingEmail },
      );
    }

    const session = await this.stripe!.checkout.sessions.create({
      mode: 'subscription',
      customer: customer ?? undefined,
      customer_email: !customer ? opts.billingEmail : undefined,
      line_items: [{ price: pricing.stripePriceId, quantity: opts.seats }],
      discounts,
      success_url: opts.successUrl,
      cancel_url: opts.cancelUrl,
      metadata: { orgId: opts.orgId, planSlug: opts.planSlug, interval: opts.interval, couponCode: opts.couponCode ?? '' },
      subscription_data: {
        trial_period_days: plan.trialDays > 0 ? plan.trialDays : undefined,
        metadata: { orgId: opts.orgId },
      },
    });

    return session.url!;
  }

  async createPortalSession(stripeCustomerId: string, returnUrl: string): Promise<string> {
    const session = await this.client.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: returnUrl,
    });
    return session.url;
  }

  // ─── Webhook handling ──────────────────────────────────────────────────────

  constructEvent(payload: Buffer, signature: string): Stripe.Event {
    const secret = this.config.getOrThrow<string>('STRIPE_WEBHOOK_SECRET');
    return this.client.webhooks.constructEvent(payload, signature, secret);
  }

  async syncSubscriptionFromStripe(
    stripeSubscription: Stripe.Subscription,
    orgId: string,
  ): Promise<void> {
    const priceId = stripeSubscription.items.data[0]?.price.id;
    const pricing = priceId
      ? await this.planPricingRepo.findOne({ where: { stripePriceId: priceId } })
      : null;

    const statusMap: Record<string, string> = {
      trialing: 'trialing',
      active: 'active',
      past_due: 'past_due',
      canceled: 'canceled',
      unpaid: 'unpaid',
      paused: 'paused',
    };

    const update: Partial<OrgSubscription> = {
      stripeSubscriptionId: stripeSubscription.id,
      stripeCustomerId: stripeSubscription.customer as string,
      status: (statusMap[stripeSubscription.status] ?? 'active') as any,
      seatsPurchased: stripeSubscription.items.data[0]?.quantity ?? 1,
      // In Stripe API ≥2025-08-27, current_period_* moved from Subscription to SubscriptionItem
      currentPeriodStart: stripeSubscription.items.data[0]?.current_period_start
        ? new Date(stripeSubscription.items.data[0].current_period_start * 1000)
        : null,
      currentPeriodEnd: stripeSubscription.items.data[0]?.current_period_end
        ? new Date(stripeSubscription.items.data[0].current_period_end * 1000)
        : null,
      trialEndsAt: stripeSubscription.trial_end
        ? new Date(stripeSubscription.trial_end * 1000)
        : null,
      canceledAt: stripeSubscription.canceled_at
        ? new Date(stripeSubscription.canceled_at * 1000)
        : null,
    };

    if (pricing) {
      update.planId = pricing.planId;
      update.billingInterval = pricing.interval;
      update.pricePerSeat = pricing.pricePerSeat;
    }

    const existing = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (existing) {
      await this.subscriptionRepo.update({ orgId }, update);
    } else {
      await this.subscriptionRepo.save(this.subscriptionRepo.create({ orgId, ...update }));
    }
  }

  async listInvoices(
    orgId: string,
    limit = 24,
  ): Promise<{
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
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub?.stripeCustomerId) {
      return { items: [], total: 0 };
    }
    const invoices = await this.client.invoices.list({
      customer: sub.stripeCustomerId,
      limit,
    });
    return {
      items: invoices.data.map((inv) => ({
        id: inv.id,
        number: inv.number,
        status: inv.status ?? null,
        amountDue: inv.amount_due,
        amountPaid: inv.amount_paid,
        currency: inv.currency,
        created: inv.created ? new Date(inv.created * 1000) : null,
        periodStart: inv.period_start ? new Date(inv.period_start * 1000) : null,
        periodEnd: inv.period_end ? new Date(inv.period_end * 1000) : null,
        pdfUrl: inv.invoice_pdf ?? null,
        hostedUrl: inv.hosted_invoice_url ?? null,
      })),
      total: invoices.data.length,
    };
  }

  /** Cancel active Stripe subscription when an org is deleted (best-effort when Stripe disabled). */
  async cancelOrgSubscription(orgId: string): Promise<{
    stripeCanceled: boolean;
    stripeSubscriptionId?: string;
  }> {
    if (!this.isEnabled) {
      return { stripeCanceled: false };
    }
    const sub = await this.subscriptionRepo.findOne({ where: { orgId } });
    if (!sub?.stripeSubscriptionId) {
      return { stripeCanceled: false };
    }
    await this.client.subscriptions.cancel(sub.stripeSubscriptionId);
    this.logger.log(
      `Canceled Stripe subscription ${sub.stripeSubscriptionId} for org ${orgId}`,
    );
    return {
      stripeCanceled: true,
      stripeSubscriptionId: sub.stripeSubscriptionId,
    };
  }
}

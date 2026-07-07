import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { ClientProxy } from '@nestjs/microservices';
import { StripeService } from './services/stripe.service';
import { BillingService } from './services/billing.service';
import type Stripe from 'stripe';

@Controller('webhooks')
export class StripeWebhookController {
  private readonly logger = new Logger(StripeWebhookController.name);

  constructor(
    private readonly stripeService: StripeService,
    private readonly billingService: BillingService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  @Post('stripe')
  @HttpCode(200)
  async handleStripeWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string,
  ): Promise<{ received: boolean }> {
    if (!this.stripeService.isEnabled) return { received: true };

    const rawBody = req.rawBody ?? (req as any).body;
    let event: Stripe.Event;
    try {
      event = this.stripeService.constructEvent(
        Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(JSON.stringify(rawBody)),
        signature,
      );
    } catch (err) {
      const msg = (err as Error).message ?? 'Webhook signature verification failed';
      this.logger.warn(`Stripe signature invalid: ${msg}`);
      // Return 400 — Stripe retries on 4xx/5xx, so we must signal the bad request.
      throw new BadRequestException({
        code: 'STRIPE_SIGNATURE_INVALID',
        message: msg,
      });
    }

    // Idempotency — atomic claim; concurrent deliveries only one proceeds
    const orgIdFromMeta = (event.data.object as { metadata?: { orgId?: string } })?.metadata
      ?.orgId;
    const claimed = await this.billingService.tryClaimStripeEvent(
      event.id,
      orgIdFromMeta ?? null,
      event.type,
      event.data.object as unknown as Record<string, unknown>,
    );
    if (!claimed) {
      this.logger.debug(JSON.stringify({ event: 'stripe_webhook_skipped', type: event.type, eventId: event.id, reason: 'already_processed' }));
      return { received: true };
    }

    const t0 = Date.now();
    try {
      await this.processEvent(event);
      this.logger.log(JSON.stringify({
        event: 'stripe_webhook_success',
        type: event.type,
        eventId: event.id,
        duration_ms: Date.now() - t0,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Processing error';
      this.logger.error(
        JSON.stringify({ event: 'stripe_webhook_error', type: event.type, eventId: event.id, error: msg, duration_ms: Date.now() - t0 }),
        err instanceof Error ? err.stack : undefined,
      );
      // Retriable failures propagate as 5xx so Stripe retries them.
      if ((err as any)?.isRetriable === true) throw err;
      // Non-retriable: acknowledge to Stripe (200) and record error in billing_events for audit.
      const errorOrgId = (event.data.object as { metadata?: { orgId?: string } })?.metadata?.orgId;
      await this.billingService.logBillingEvent(
        errorOrgId ?? null,
        `${event.type}.error`,
        { eventId: event.id, error: msg },
      ).catch(() => { /* best-effort audit log */ });
    }

    return { received: true };
  }

  private async processEvent(event: Stripe.Event): Promise<void> {
    const orgId = (event.data.object as any)?.metadata?.orgId as string | undefined;

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.metadata?.orgId && session.subscription) {
          const sub = await this.stripeService.client.subscriptions.retrieve(
            session.subscription as string,
          );
          await this.stripeService.syncSubscriptionFromStripe(sub, session.metadata.orgId);
          if (session.metadata.couponCode) {
            await this.billingService.incrementCouponRedemption(
              session.metadata.couponCode,
              session.metadata.orgId,
            );
          }
          this.eventClient.emit('subscription.activated', {
            orgId: session.metadata.orgId,
            planSlug: session.metadata.planSlug,
            interval: session.metadata.interval,
          });
          this.eventClient.emit('entitlements.invalidate', { orgId: session.metadata.orgId });
        }
        break;
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription;
        const mOrgId = sub.metadata?.orgId;
        if (mOrgId) {
          await this.stripeService.syncSubscriptionFromStripe(sub, mOrgId);
          this.eventClient.emit('subscription.updated', { orgId: mOrgId, status: sub.status });
          this.eventClient.emit('entitlements.invalidate', { orgId: mOrgId });
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const mOrgId = sub.metadata?.orgId;
        if (mOrgId) {
          await this.billingService.updateSubscriptionStatus(mOrgId, 'canceled', {
            canceledAt: new Date(),
          });
          this.eventClient.emit('subscription.canceled', { orgId: mOrgId });
          this.eventClient.emit('entitlements.invalidate', { orgId: mOrgId });
        }
        break;
      }

      case 'invoice.paid': {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = this.stripeService.getSubscriptionIdFromInvoice(invoice);
        let resolvedOrgId = orgId;
        if (subId) {
          const sub = await this.stripeService.client.subscriptions.retrieve(subId);
          resolvedOrgId =
            resolvedOrgId ?? (sub.metadata?.orgId as string | undefined);
          if (resolvedOrgId) {
            await this.stripeService.syncSubscriptionFromStripe(sub, resolvedOrgId);
          }
        }
        if (resolvedOrgId) {
          this.eventClient.emit('entitlements.invalidate', { orgId: resolvedOrgId });
        }
        break;
      }

      case 'invoice.payment_failed': {
        if (orgId) {
          await this.billingService.updateSubscriptionStatus(orgId, 'past_due');
          this.eventClient.emit('subscription.payment_failed', { orgId });
        }
        break;
      }

      default:
        this.logger.debug(`Unhandled Stripe event: ${event.type}`);
    }
  }
}

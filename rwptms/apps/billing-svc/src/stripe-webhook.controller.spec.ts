import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeService } from './services/stripe.service';
import { BillingService } from './services/billing.service';
import type { Request } from 'express';

const mockStripeService = () => ({
  isEnabled: true,
  constructEvent: jest.fn(),
  client: {
    subscriptions: { retrieve: jest.fn() },
  },
  syncSubscriptionFromStripe: jest.fn(),
  getSubscriptionIdFromInvoice: jest.fn(),
});

const mockBillingService = () => ({
  tryClaimStripeEvent: jest.fn(),
  isStripeEventProcessed: jest.fn(),
  logBillingEvent: jest.fn(),
  updateSubscriptionStatus: jest.fn(),
  incrementCouponRedemption: jest.fn(),
});

const mockEventClient = () => ({ emit: jest.fn() });

function makeReq(body?: Buffer): Request & { rawBody?: Buffer } {
  return { rawBody: body ?? Buffer.from('{}') } as Request & { rawBody?: Buffer };
}

describe('StripeWebhookController', () => {
  let controller: StripeWebhookController;
  let stripeService: ReturnType<typeof mockStripeService>;
  let billingService: ReturnType<typeof mockBillingService>;
  let eventClient: ReturnType<typeof mockEventClient>;

  beforeEach(async () => {
    stripeService = mockStripeService();
    billingService = mockBillingService();
    eventClient = mockEventClient();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [StripeWebhookController],
      providers: [
        { provide: StripeService, useValue: stripeService },
        { provide: BillingService, useValue: billingService },
        { provide: 'EVENT_CLIENT', useValue: eventClient },
      ],
    }).compile();

    controller = module.get<StripeWebhookController>(StripeWebhookController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('handleStripeWebhook', () => {
    it('returns { received: true } when Stripe is disabled', async () => {
      stripeService.isEnabled = false;
      const result = await controller.handleStripeWebhook(makeReq(), 'sig');
      expect(result).toEqual({ received: true });
      expect(stripeService.constructEvent).not.toHaveBeenCalled();
    });

    it('throws BadRequestException on signature failure', async () => {
      stripeService.constructEvent.mockImplementation(() => {
        throw new Error('Webhook signature verification failed');
      });

      await expect(
        controller.handleStripeWebhook(makeReq(), 'bad-sig'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('skips processing when event is already processed (idempotency)', async () => {
      const event = {
        id: 'evt_already',
        type: 'checkout.session.completed',
        data: { object: {} },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(false);

      const result = await controller.handleStripeWebhook(makeReq(), 'sig');

      expect(result).toEqual({ received: true });
      expect(stripeService.syncSubscriptionFromStripe).not.toHaveBeenCalled();
    });

    it('handles checkout.session.completed and emits subscription.activated', async () => {
      const sub = { id: 'sub_123', metadata: { orgId: 'org-1' } };
      const session = {
        subscription: 'sub_123',
        metadata: { orgId: 'org-1', planSlug: 'team', interval: 'monthly' },
      };
      const event = {
        id: 'evt_checkout',
        type: 'checkout.session.completed',
        data: { object: session },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(true);
      stripeService.client.subscriptions.retrieve.mockResolvedValue(sub);
      stripeService.syncSubscriptionFromStripe.mockResolvedValue(undefined);

      await controller.handleStripeWebhook(makeReq(), 'sig');

      expect(stripeService.syncSubscriptionFromStripe).toHaveBeenCalledWith(sub, 'org-1');
      expect(eventClient.emit).toHaveBeenCalledWith('subscription.activated', expect.objectContaining({ orgId: 'org-1' }));
      expect(eventClient.emit).toHaveBeenCalledWith('entitlements.invalidate', { orgId: 'org-1' });
    });

    it('handles customer.subscription.updated and invalidates cache', async () => {
      const sub = {
        id: 'sub_upd',
        status: 'active',
        metadata: { orgId: 'org-2' },
        data: { object: { id: 'sub_upd', status: 'active', metadata: { orgId: 'org-2' } } },
      };
      const event = {
        id: 'evt_update',
        type: 'customer.subscription.updated',
        data: { object: sub },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(true);
      stripeService.syncSubscriptionFromStripe.mockResolvedValue(undefined);

      await controller.handleStripeWebhook(makeReq(), 'sig');

      expect(eventClient.emit).toHaveBeenCalledWith('subscription.updated', expect.objectContaining({ orgId: 'org-2' }));
      expect(eventClient.emit).toHaveBeenCalledWith('entitlements.invalidate', { orgId: 'org-2' });
    });

    it('handles customer.subscription.deleted and sets canceled status', async () => {
      const sub = {
        id: 'sub_del',
        metadata: { orgId: 'org-3' },
      };
      const event = {
        id: 'evt_delete',
        type: 'customer.subscription.deleted',
        data: { object: sub },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(true);
      billingService.updateSubscriptionStatus.mockResolvedValue(undefined);

      await controller.handleStripeWebhook(makeReq(), 'sig');

      expect(billingService.updateSubscriptionStatus).toHaveBeenCalledWith(
        'org-3',
        'canceled',
        expect.objectContaining({ canceledAt: expect.any(Date) }),
      );
      expect(eventClient.emit).toHaveBeenCalledWith('entitlements.invalidate', { orgId: 'org-3' });
    });

    it('handles invoice.paid and invalidates entitlements (orgId resolved via subscription metadata)', async () => {
      const invoice = { id: 'in_1', metadata: {}, subscription: 'sub_paid' };
      const sub = { id: 'sub_paid', metadata: { orgId: 'org-paid' } };
      const event = {
        id: 'evt_invoice_paid',
        type: 'invoice.paid',
        data: { object: invoice },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(true);
      stripeService.getSubscriptionIdFromInvoice.mockReturnValue('sub_paid');
      stripeService.client.subscriptions.retrieve.mockResolvedValue(sub);
      stripeService.syncSubscriptionFromStripe.mockResolvedValue(undefined);

      await controller.handleStripeWebhook(makeReq(), 'sig');

      expect(stripeService.syncSubscriptionFromStripe).toHaveBeenCalledWith(sub, 'org-paid');
      expect(eventClient.emit).toHaveBeenCalledWith('entitlements.invalidate', { orgId: 'org-paid' });
    });

    it('returns { received: true } when processEvent throws non-retriable error', async () => {
      const event = {
        id: 'evt_fail',
        type: 'unknown.event',
        data: { object: {} },
      };
      stripeService.constructEvent.mockReturnValue(event);
      billingService.tryClaimStripeEvent.mockResolvedValue(true);

      const result = await controller.handleStripeWebhook(makeReq(), 'sig');
      expect(result).toEqual({ received: true });
    });
  });
});

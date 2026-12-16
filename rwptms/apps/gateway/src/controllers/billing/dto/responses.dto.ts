import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

// ─── Shared billing shapes ──────────────────────────────────────────────────

export class PlanPricingDto {
  @ApiProperty({ example: 'monthly', enum: ['monthly', 'annual'] })
  interval!: string;

  @ApiProperty({ example: '8.00' })
  pricePerSeat!: string;

  @ApiProperty({ example: 'usd' })
  currency!: string;

  @ApiPropertyOptional({ example: 'price_1QxYzAbCdEfGhIjKl' })
  stripePriceId?: string | null;

  @ApiPropertyOptional({ example: true })
  isActive?: boolean;
}

export class PlanFeatureOnPlanDto {
  @ApiProperty({ example: 'monitor.agent' })
  key!: string;

  @ApiProperty({ example: 'Desktop Agent' })
  name!: string;

  @ApiPropertyOptional({ example: 'monitor' })
  category?: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  limitValue?: number | null;
}

export class PlanOfferSummaryDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  id!: string;

  @ApiProperty({ example: 'Launch Promo' })
  name!: string;

  @ApiProperty({ example: 'percent_off' })
  offerType!: string;

  @ApiPropertyOptional({ example: '20.00' })
  discountPercent?: string | null;

  @ApiPropertyOptional({ example: 'LAUNCH20' })
  couponCode?: string | null;

  @ApiPropertyOptional({ example: 3 })
  durationMonths?: number | null;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  validUntil?: string | Date | null;
}

export class PlanDto {
  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  id!: string;

  @ApiProperty({ example: 'team' })
  slug!: string;

  @ApiProperty({ example: 'Team' })
  name!: string;

  @ApiPropertyOptional({ example: 'Best for growing teams' })
  tagline?: string | null;

  @ApiPropertyOptional({ example: 100 })
  maxUsers?: number | null;

  @ApiPropertyOptional({ example: 50 })
  maxProjects?: number | null;

  @ApiPropertyOptional({ example: 14 })
  trialDays?: number;

  @ApiPropertyOptional({ example: 5 })
  minSeats?: number;

  @ApiProperty({ example: true })
  isPublic!: boolean;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional({ example: 'cloud_shared' })
  deploymentType?: string;

  @ApiPropertyOptional({ example: 2 })
  sortOrder?: number;

  @ApiPropertyOptional({ example: 'prod_TeamPlan123' })
  stripeProductId?: string | null;

  @ApiProperty({ type: [PlanPricingDto] })
  pricing!: PlanPricingDto[];

  @ApiProperty({ type: [PlanFeatureOnPlanDto] })
  features!: PlanFeatureOnPlanDto[];

  @ApiPropertyOptional({ type: [PlanOfferSummaryDto] })
  offers?: PlanOfferSummaryDto[];
}

export class PlanEntityDto {
  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  id!: string;

  @ApiProperty({ example: 'startup' })
  slug!: string;

  @ApiProperty({ example: 'Startup' })
  name!: string;

  @ApiPropertyOptional({ example: 'For growing teams' })
  description?: string | null;

  @ApiPropertyOptional({ example: 'Scale with confidence' })
  tagline?: string | null;

  @ApiPropertyOptional({ example: 50 })
  maxUsers?: number;

  @ApiPropertyOptional({ example: 20 })
  maxProjects?: number;

  @ApiPropertyOptional({ example: 100 })
  maxStorageGb?: number;

  @ApiPropertyOptional({ example: 14 })
  trialDays?: number;

  @ApiPropertyOptional({ example: 5 })
  minSeats?: number;

  @ApiProperty({ example: true })
  isPublic!: boolean;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional({ example: 'cloud_shared' })
  deploymentType?: string;

  @ApiPropertyOptional({ example: 2 })
  sortOrder?: number;

  @ApiPropertyOptional({ example: '2026-01-15T10:00:00.000Z' })
  createdAt?: string;

  @ApiPropertyOptional({ example: '2026-03-01T12:00:00.000Z' })
  updatedAt?: string;
}

export class FeatureDto {
  @ApiProperty({ example: 'f3a8b2c1-9d4e-4f5a-b6c7-d8e9f0a1b2c3' })
  id!: string;

  @ApiProperty({ example: 'monitor.agent' })
  key!: string;

  @ApiProperty({ example: 'Desktop Agent' })
  name!: string;

  @ApiPropertyOptional({ example: 'Desktop activity monitoring agent' })
  description?: string | null;

  @ApiProperty({ example: 'monitor' })
  category!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({ example: 20 })
  sortOrder!: number;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  createdAt?: string;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt?: string;
}

export class FeatureEntitlementDto {
  @ApiProperty({ example: 'monitor.agent' })
  key!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  limitValue?: number | null;
}

export class OrgEntitlementsDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  orgId!: string;

  @ApiProperty({ example: 'team' })
  planSlug!: string;

  @ApiProperty({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  status!: string;

  @ApiProperty({ type: [FeatureEntitlementDto] })
  features!: FeatureEntitlementDto[];

  @ApiPropertyOptional({ example: 100 })
  maxUsers?: number | null;

  @ApiPropertyOptional({ example: 50 })
  maxProjects?: number | null;

  @ApiPropertyOptional({ example: 200 })
  maxStorageGb?: number | null;

  @ApiProperty({ example: 25 })
  seatsPurchased!: number;

  @ApiProperty({ example: 18 })
  seatsUsed!: number;

  @ApiProperty({ example: 'monthly', enum: ['monthly', 'annual'] })
  billingInterval!: string;

  @ApiProperty({ example: '8.00' })
  pricePerSeat!: string;

  @ApiPropertyOptional({ example: '2026-03-01T00:00:00.000Z' })
  currentPeriodStart?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-04-01T00:00:00.000Z' })
  currentPeriodEnd?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-03-15T00:00:00.000Z' })
  trialEndsAt?: string | Date | null;
}

export class OrgSubscriptionDto {
  @ApiProperty({ example: 'c4d5e6f7-8a9b-0c1d-2e3f-4a5b6c7d8e9f' })
  id!: string;

  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  orgId!: string;

  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  planId!: string;

  @ApiProperty({ example: 'monthly', enum: ['monthly', 'annual'] })
  billingInterval!: string;

  @ApiProperty({ example: '8.00' })
  pricePerSeat!: string;

  @ApiPropertyOptional({ example: '6.50', nullable: true })
  customPricePerSeat?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  appliedOfferId?: string | null;

  @ApiProperty({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  status!: string;

  @ApiPropertyOptional({ example: 'cus_StripeCustomer123' })
  stripeCustomerId?: string | null;

  @ApiPropertyOptional({ example: 'sub_StripeSubscription456' })
  stripeSubscriptionId?: string | null;

  @ApiProperty({ example: 25 })
  seatsPurchased!: number;

  @ApiProperty({ example: 18 })
  seatsUsed!: number;

  @ApiPropertyOptional({ example: 'billing@acme.com' })
  billingEmail?: string | null;

  @ApiPropertyOptional({ example: '2026-03-01T00:00:00.000Z' })
  currentPeriodStart?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-04-01T00:00:00.000Z' })
  currentPeriodEnd?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-03-15T00:00:00.000Z' })
  trialEndsAt?: string | Date | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  canceledAt?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-01-15T10:00:00.000Z' })
  createdAt?: string;

  @ApiPropertyOptional({ example: '2026-03-01T12:00:00.000Z' })
  updatedAt?: string;
}

export class SeatUsageDto {
  @ApiProperty({ example: true })
  available!: boolean;

  @ApiProperty({ example: 18 })
  used!: number;

  @ApiPropertyOptional({ example: 25 })
  purchased?: number;

  @ApiPropertyOptional({ example: 100, nullable: true })
  limit?: number | null;
}

export class UsageMetricDto {
  @ApiProperty({ example: 42 })
  used!: number;

  @ApiPropertyOptional({ example: 50, nullable: true })
  limit!: number | null;

  @ApiPropertyOptional({ example: 'hours', enum: ['hours', 'count', 'gb'] })
  unit?: string;

  @ApiPropertyOptional({ example: 'month', enum: ['month', 'day', 'total'] })
  period?: string;

  @ApiPropertyOptional({ example: true })
  available?: boolean;
}

export class StorageUsageDto {
  @ApiProperty({ example: 1073741824, description: 'Bytes used across org storage pool' })
  usedBytes!: number;

  @ApiProperty({ example: 1.0, description: 'Rounded gigabytes derived from usedBytes' })
  usedGb!: number;

  @ApiPropertyOptional({ example: 50, nullable: true })
  limitGb!: number | null;

  @ApiProperty({ example: true })
  available!: boolean;
}

export class PlanUsageSummaryDto {
  @ApiProperty({ example: 'business' })
  slug!: string;

  @ApiProperty({ example: 'business' })
  name!: string;

  @ApiProperty({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  status!: string;

  @ApiPropertyOptional({ example: '2026-03-15T00:00:00.000Z', nullable: true })
  trialEndsAt!: string | Date | null;

  @ApiPropertyOptional({ example: '2026-03-01T00:00:00.000Z', nullable: true })
  currentPeriodStart!: string | Date | null;

  @ApiPropertyOptional({ example: '2026-04-01T00:00:00.000Z', nullable: true })
  currentPeriodEnd!: string | Date | null;
}

export class OrgUsageDto {
  @ApiProperty({ type: SeatUsageDto })
  seats!: SeatUsageDto;

  @ApiProperty({ type: UsageMetricDto })
  projects!: UsageMetricDto;

  @ApiProperty({ type: StorageUsageDto })
  storage!: StorageUsageDto;

  @ApiProperty({
    type: 'object',
    additionalProperties: { $ref: '#/components/schemas/UsageMetricDto' },
    example: {
      'collab.meetings': { used: 42, limit: 50, unit: 'hours', period: 'month', available: true },
      'monitor.screenshots': { used: 180, limit: 200, unit: 'count', period: 'month', available: true },
    },
    description: 'Metered feature usage keyed by feature key (e.g. collab.meetings)',
  })
  features!: Record<string, UsageMetricDto>;

  @ApiProperty({ type: PlanUsageSummaryDto })
  plan!: PlanUsageSummaryDto;

  @ApiProperty({
    example: '2026-07-01T00:00:00.000Z',
    description: 'Start of the current usage metering window (UTC)',
  })
  periodStart!: string | Date;

  @ApiProperty({
    example: '2026-08-01T00:00:00.000Z',
    description: 'End of the current usage metering window (UTC)',
  })
  periodEnd!: string | Date;
}

export class InvoiceItemDto {
  @ApiProperty({ example: 'in_1QxYzAbCdEfGhIjKl' })
  id!: string;

  @ApiPropertyOptional({ example: 'INV-2026-0042' })
  number!: string | null;

  @ApiPropertyOptional({ example: 'paid', enum: ['draft', 'open', 'paid', 'void', 'uncollectible'] })
  status!: string | null;

  @ApiProperty({ example: 8000, description: 'Amount due in smallest currency unit (cents)' })
  amountDue!: number;

  @ApiProperty({ example: 8000 })
  amountPaid!: number;

  @ApiProperty({ example: 'usd' })
  currency!: string;

  @ApiPropertyOptional({ example: '2026-03-01T12:00:00.000Z' })
  created!: string | Date | null;

  @ApiPropertyOptional({ example: '2026-03-01T00:00:00.000Z' })
  periodStart!: string | Date | null;

  @ApiPropertyOptional({ example: '2026-04-01T00:00:00.000Z' })
  periodEnd!: string | Date | null;

  @ApiPropertyOptional({
    example: 'https://pay.stripe.com/invoice/acct_xxx/pdf',
    description: 'Direct PDF download URL from Stripe',
  })
  pdfUrl!: string | null;

  @ApiPropertyOptional({
    example: 'https://invoice.stripe.com/i/acct_xxx/test_xxx',
    description: 'Hosted invoice page for customer',
  })
  hostedUrl!: string | null;
}

export class InvoicesListDto {
  @ApiProperty({ type: [InvoiceItemDto] })
  items!: InvoiceItemDto[];

  @ApiProperty({ example: 12 })
  total!: number;
}

export class StripeUrlDto {
  @ApiProperty({
    example: 'https://checkout.stripe.com/c/pay/cs_test_a1b2c3...',
    description: 'Redirect the browser to this URL to complete checkout or manage billing',
  })
  url!: string;
}

export class CouponOfferPreviewDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  id!: string;

  @ApiProperty({ example: 'Launch Promo' })
  name!: string;

  @ApiProperty({ example: 'percent_off' })
  offerType!: string;

  @ApiPropertyOptional({ example: '20.00' })
  discountPercent?: string | null;

  @ApiPropertyOptional({ example: 3 })
  durationMonths?: number | null;
}

export class CouponValidationDto {
  @ApiProperty({ example: true })
  valid!: boolean;

  @ApiPropertyOptional({ type: CouponOfferPreviewDto, nullable: true })
  offer!: CouponOfferPreviewDto | null;
}

export class PlanOfferDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  id!: string;

  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  planId!: string;

  @ApiProperty({ example: 'Launch Promo' })
  name!: string;

  @ApiPropertyOptional({ example: '20% off first 3 months' })
  description?: string | null;

  @ApiProperty({ example: 'percent_off' })
  offerType!: string;

  @ApiPropertyOptional({ example: '20.00' })
  discountPercent?: string | null;

  @ApiPropertyOptional({ example: '50.00' })
  discountAmount?: string | null;

  @ApiPropertyOptional({ example: 'LAUNCH20' })
  couponCode?: string | null;

  @ApiPropertyOptional({ example: 3 })
  durationMonths?: number | null;

  @ApiPropertyOptional({ example: 30 })
  trialDaysOverride?: number | null;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  validFrom?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  validUntil?: string | Date | null;

  @ApiPropertyOptional({ example: 100 })
  maxRedemptions?: number | null;

  @ApiProperty({ example: 0 })
  redemptionsUsed!: number;

  @ApiProperty({ example: true })
  isPublic!: boolean;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional({ example: 'coupon_StripeCoupon789' })
  stripeCouponId?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  orgId?: string | null;
}

export class FeatureOverrideDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  orgId!: string;

  @ApiProperty({ example: 'monitor.agent' })
  featureKey!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  limitValue?: number | null;

  @ApiPropertyOptional({ example: '2027-01-01T00:00:00.000Z' })
  expiresAt?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-02-01T00:00:00.000Z' })
  createdAt?: string;
}

export class SubscriptionListItemDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  orgId!: string;

  @ApiPropertyOptional({ example: 'team' })
  planSlug!: string | null;

  @ApiPropertyOptional({ example: 'Team' })
  planName!: string | null;

  @ApiProperty({ example: 'active' })
  status!: string;

  @ApiProperty({ example: 25 })
  seatsPurchased!: number;

  @ApiProperty({ example: 18 })
  seatsUsed!: number;

  @ApiProperty({ example: 'monthly' })
  billingInterval!: string;

  @ApiProperty({ example: '8.00' })
  pricePerSeat!: string;

  @ApiPropertyOptional({ example: '2026-03-15T00:00:00.000Z' })
  trialEndsAt?: string | Date | null;

  @ApiPropertyOptional({ example: '2026-04-01T00:00:00.000Z' })
  currentPeriodEnd?: string | Date | null;

  @ApiPropertyOptional({ example: 'billing@acme.com' })
  billingEmail?: string | null;

  @ApiPropertyOptional({ example: '2026-01-15T10:00:00.000Z' })
  createdAt?: string;
}

export class SubscriptionsListDataDto {
  @ApiProperty({ type: [SubscriptionListItemDto] })
  items!: SubscriptionListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 50 })
  limit!: number;
}

export class OkActionDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

// ─── Response envelopes ───────────────────────────────────────────────────────

export class BillingPlansCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [PlanDto] })
  data!: PlanDto[];
}

export class BillingCouponValidationResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: CouponValidationDto })
  data!: CouponValidationDto;
}

export class BillingEntitlementsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OrgEntitlementsDto })
  data!: OrgEntitlementsDto;
}

export class BillingSeatUsageResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SeatUsageDto })
  data!: SeatUsageDto;
}

export class BillingUsageResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OrgUsageDto })
  data!: OrgUsageDto;
}

export class BillingInvoicesResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: InvoicesListDto })
  data!: InvoicesListDto;
}

export class BillingStripeUrlResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: StripeUrlDto })
  data!: StripeUrlDto;
}

export class BillingFeatureCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [FeatureDto] })
  data!: FeatureDto[];
}

export class BillingFeatureResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: FeatureDto })
  data!: FeatureDto;
}

export class BillingPlanResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: PlanEntityDto })
  data!: PlanEntityDto;
}

export class BillingPlanFormattedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: PlanDto })
  data!: PlanDto;
}

export class BillingPlansAdminCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [PlanDto] })
  data!: PlanDto[];
}

export class BillingOfferResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: PlanOfferDto })
  data!: PlanOfferDto;
}

export class BillingOkResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OkActionDto })
  data!: OkActionDto;
}

export class BillingSubscriptionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OrgSubscriptionDto })
  data!: OrgSubscriptionDto;
}

export class BillingSubscriptionsListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SubscriptionsListDataDto })
  data!: SubscriptionsListDataDto;
}

export class BillingFeatureOverrideCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [FeatureOverrideDto] })
  data!: FeatureOverrideDto[];
}

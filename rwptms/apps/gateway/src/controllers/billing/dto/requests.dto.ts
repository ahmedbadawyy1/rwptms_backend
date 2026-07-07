import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

// ─── Public billing (org admin) ─────────────────────────────────────────────

export class ValidateCouponDto {
  @ApiProperty({ example: 'LAUNCH20', description: 'Coupon code entered at checkout' })
  @IsString()
  @MinLength(1)
  couponCode!: string;

  @ApiPropertyOptional({ example: 'team', description: 'Plan slug to validate against' })
  @IsOptional()
  @IsString()
  planSlug?: string;
}

export class CreateCheckoutDto {
  @ApiProperty({ example: 'team', enum: ['free', 'team', 'business', 'enterprise'] })
  @IsString()
  planSlug!: string;

  @ApiProperty({ example: 10, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seats!: number;

  @ApiProperty({ example: 'monthly', enum: ['monthly', 'annual'] })
  @IsEnum(['monthly', 'annual'])
  interval!: 'monthly' | 'annual';

  @ApiPropertyOptional({ example: 'LAUNCH20' })
  @IsOptional()
  @IsString()
  couponCode?: string;
}

export class CreatePortalSessionDto {
  @ApiPropertyOptional({
    example: 'https://acme.taskio.digital/settings/billing',
    description: 'Where Stripe redirects after the customer portal session',
  })
  @IsOptional()
  @IsString()
  returnUrl?: string;
}

export class ScheduleDowngradeDto {
  @ApiProperty({
    example: 'team',
    description:
      'Target plan slug. Downgrade takes effect at end of current billing period (Stripe schedule).',
    enum: ['free', 'team', 'business'],
  })
  @IsString()
  planSlug!: string;
}

// ─── Plan Builder (super admin) ─────────────────────────────────────────────

export class CreateFeatureDto {
  @ApiProperty({ example: 'monitor.agent' })
  @IsString()
  key!: string;

  @ApiProperty({ example: 'Desktop Agent' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ example: 'Desktop activity monitoring agent' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'monitor' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class CreatePlanDto {
  @ApiProperty({ example: 'startup' })
  @IsString()
  slug!: string;

  @ApiProperty({ example: 'Startup' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ example: 'For growing teams' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'Everything you need to scale' })
  @IsOptional()
  @IsString()
  tagline?: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxUsers?: number;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxProjects?: number;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxStorageGb?: number;

  @ApiPropertyOptional({ example: 14 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  trialDays?: number;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  minSeats?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({
    example: 'cloud_shared',
    enum: ['cloud_shared', 'cloud_dedicated', 'on_prem'],
  })
  @IsOptional()
  @IsString()
  deploymentType?: string;
}

export class UpdatePlanDto {
  @ApiPropertyOptional({ example: 'Team Plan' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 'Best for HR teams' })
  @IsOptional()
  @IsString()
  tagline?: string;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxUsers?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class PlanFeatureAssignmentDto {
  @ApiProperty({ example: 'monitor.agent' })
  @IsString()
  featureKey!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limitValue?: number | null;
}

export class SetPlanFeaturesDto {
  @ApiProperty({ type: [PlanFeatureAssignmentDto] })
  @ValidateNested({ each: true })
  @Type(() => PlanFeatureAssignmentDto)
  features!: PlanFeatureAssignmentDto[];
}

export class PlanPricingItemDto {
  @ApiProperty({ example: 'monthly', enum: ['monthly', 'annual'] })
  @IsEnum(['monthly', 'annual'])
  interval!: 'monthly' | 'annual';

  @ApiProperty({ example: '8.00', description: 'Price per seat (USD)' })
  @IsString()
  pricePerSeat!: string;

  @ApiPropertyOptional({ example: 'usd' })
  @IsOptional()
  @IsString()
  currency?: string;
}

export class SetPlanPricingDto {
  @ApiProperty({ type: [PlanPricingItemDto] })
  @ValidateNested({ each: true })
  @Type(() => PlanPricingItemDto)
  pricing!: PlanPricingItemDto[];
}

export class CreateOfferDto {
  @ApiProperty({ example: 'Launch Promo' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ example: '20% off first 3 months' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    example: 'percent_off',
    enum: ['percent_off', 'fixed_amount_off', 'extended_trial', 'annual_bonus', 'coupon_code'],
  })
  @IsString()
  offerType!: string;

  @ApiPropertyOptional({ example: '20.00' })
  @IsOptional()
  @IsString()
  discountPercent?: string;

  @ApiPropertyOptional({ example: '50.00' })
  @IsOptional()
  @IsString()
  discountAmount?: string;

  @ApiPropertyOptional({ example: 'LAUNCH20' })
  @IsOptional()
  @IsString()
  couponCode?: string;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  durationMonths?: number;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  trialDaysOverride?: number;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  validFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxRedemptions?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({
    example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab',
    description: 'Set for private Enterprise-only offers',
  })
  @IsOptional()
  @IsUUID()
  orgId?: string;
}

export class UpdateOfferDto {
  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;
}

export class OverrideOrgSubscriptionDto {
  @ApiPropertyOptional({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @IsOptional()
  @IsUUID()
  planId?: string;

  @ApiPropertyOptional({ example: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seatsPurchased?: number;

  @ApiPropertyOptional({ example: '12.50' })
  @IsOptional()
  @IsString()
  customPricePerSeat?: string;

  @ApiPropertyOptional({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ example: 'annual', enum: ['monthly', 'annual'] })
  @IsOptional()
  @IsEnum(['monthly', 'annual'])
  billingInterval?: 'monthly' | 'annual';
}

export class UpsertFeatureOverrideDto {
  @ApiProperty({ example: 'monitor.agent' })
  @IsString()
  featureKey!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limitValue?: number;

  @ApiPropertyOptional({ example: '2027-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class ListSubscriptionsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @IsOptional()
  @IsEnum(['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'])
  status?: string;
}

// ─── Super Admin — tenant management ───────────────────────────────────────

export class ListTenantsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  page?: number;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  limit?: number;

  @ApiPropertyOptional({ example: 'acme' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ example: 'true', enum: ['true', 'false'] })
  @IsOptional()
  @IsString()
  isActive?: string;
}

export class UpdateOrgStatusDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}

export class UpdateOrgTenantDto {
  @ApiPropertyOptional({
    example: 'dedicated_instance',
    enum: ['shared', 'dedicated_schema', 'dedicated_instance', 'on_prem'],
  })
  @IsOptional()
  @IsString()
  tenantTier?: string;

  @ApiPropertyOptional({ example: 'enterprise_acme', nullable: true })
  @IsOptional()
  @IsString()
  dbConnectionKey?: string | null;

  @ApiPropertyOptional({ example: 'portal.acme.com', nullable: true })
  @IsOptional()
  @IsString()
  customDomain?: string | null;
}

export class UpdateOrgPlanDto {
  @ApiPropertyOptional({ example: 'team' })
  @IsOptional()
  @IsString()
  plan?: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxUsers?: number;
}

export class PublishAgentVersionDto {
  @ApiProperty({ example: '2.4.1' })
  @IsString()
  version!: string;

  @ApiPropertyOptional({ example: 'Bug fixes and performance improvements' })
  @IsOptional()
  @IsString()
  releaseNotes?: string;
}

export class BackfillDailyReportsDto {
  @ApiPropertyOptional({
    example: '2026-03-01',
    description: 'Single day (YYYY-MM-DD). Preferred over startDate/endDate.',
  })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({
    example: '2026-03-01',
    description: 'Inclusive range start (max 14 days). Ignored if date is set.',
  })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-03-14' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab',
    description: 'Limit backfill to one organization',
  })
  @IsOptional()
  @IsUUID()
  orgId?: string;
}

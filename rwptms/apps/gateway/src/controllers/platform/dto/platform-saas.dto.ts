import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';

// ─── Platform coupons ───────────────────────────────────────────────────────

export class CreatePlatformCouponDto {
  @ApiProperty({ example: 'LAUNCH20', description: 'Unique promo code (stored uppercase)' })
  @IsString()
  @MinLength(3)
  couponCode!: string;

  @ApiProperty({ example: 'Launch 20% off' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ example: 'percent_off', enum: ['percent_off', 'coupon_code'] })
  @IsOptional()
  @IsString()
  offerType?: string;

  @ApiPropertyOptional({ example: '20.00' })
  @IsOptional()
  @IsString()
  discountPercent?: string;

  @ApiPropertyOptional({ example: 3, description: 'Months the discount repeats on subscription' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  durationMonths?: number;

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

  @ApiProperty({
    example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a',
    description: 'Plan UUID this coupon applies to',
  })
  @IsUUID()
  planId!: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}

export class UpdatePlatformCouponDto {
  @ApiPropertyOptional({ example: 'Launch 20% off' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 'Limited-time launch discount' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '20.00' })
  @IsOptional()
  @IsString()
  discountPercent?: string;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  durationMonths?: number;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  validFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;

  @ApiPropertyOptional({ example: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxRedemptions?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}

export class CouponListQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @IsOptional()
  @IsUUID()
  planId?: string;
}

export class CouponListDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  items!: unknown[];

  @ApiProperty({ example: 15 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 50 })
  limit!: number;
}

export class CouponListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: CouponListDto })
  data!: CouponListDto;
}

export class CouponSubscriberListQueryDto {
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
  limit?: number;
}

export class PlanSubscriberListQueryDto extends CouponSubscriberListQueryDto {
  @ApiPropertyOptional({
    example: 'active',
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @IsOptional()
  @IsEnum(['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'])
  status?: string;
}

// ─── Platform analytics ─────────────────────────────────────────────────────

export class PlatformAnalyticsDto {
  @ApiProperty({ example: 128 })
  totalSubscriptions!: number;

  @ApiProperty({
    example: { active: 95, trialing: 12, past_due: 3, canceled: 18 },
    description: 'Subscription counts grouped by status',
  })
  byStatus!: Record<string, number>;

  @ApiProperty({ example: 12450.0, description: 'Estimated monthly recurring revenue (USD)' })
  mrr!: number;

  @ApiProperty({ example: 107 })
  activeTenants!: number;

  @ApiPropertyOptional({ example: 42 })
  orgCount?: number;

  @ApiPropertyOptional({ example: 890 })
  userCount?: number;
}

export class PlatformAnalyticsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: PlatformAnalyticsDto })
  data!: PlatformAnalyticsDto;
}

// ─── Platform support queue ─────────────────────────────────────────────────

export class PlatformSupportListQueryDto {
  @ApiPropertyOptional({
    example: 'open',
    enum: ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'],
  })
  @IsOptional()
  @IsEnum(['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'])
  status?: string;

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
  limit?: number;
}

export class PlatformAddSupportMessageDto {
  @ApiProperty({ example: 'We have applied a fix — please try checkout again.' })
  @IsString()
  @MinLength(1)
  body!: string;

  @ApiProperty({
    example: 'f1e2d3c4-b5a6-9788-7654-3210fedcba98',
    description: 'Platform operator user id (author)',
  })
  @IsUUID()
  operatorId!: string;
}

export class PlatformUpdateTicketStatusDto {
  @ApiProperty({
    example: 'resolved',
    enum: ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'],
  })
  @IsEnum(['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'])
  status!: string;
}

export class PlatformAssignTicketDto {
  @ApiProperty({ example: 'f1e2d3c4-b5a6-9788-7654-3210fedcba98' })
  @IsUUID()
  operatorId!: string;
}

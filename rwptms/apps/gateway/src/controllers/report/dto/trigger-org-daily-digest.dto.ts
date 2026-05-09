import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';

/**
 * Body for `POST /v1/reports/admin/trigger-org-daily-digest`.
 *
 * - `org_admin`: `orgId` is optional and ignored (always defaults to caller's
 *   own org for safety; an explicit mismatch is rejected with 403).
 * - `super_admin`: `orgId` is required.
 */
export class TriggerOrgDailyDigestDto {
  @ApiPropertyOptional({
    example: '7b3c8e0a-2f7e-4a1d-9b85-aa01c4cb28e1',
    description:
      'Target organization. Required for super_admin. Optional for org_admin (defaults to caller’s org; an explicit mismatch returns 403).',
  })
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @ApiProperty({
    example: '2026-05-08',
    description: 'Calendar date (UTC) of the digest to re-fire. Format: YYYY-MM-DD.',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;
}

export class TriggerOrgDailyDigestDataDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiProperty({ example: '7b3c8e0a-2f7e-4a1d-9b85-aa01c4cb28e1' })
  orgId!: string;

  @ApiProperty({ example: '2026-05-08' })
  date!: string;

  @ApiProperty({
    example: true,
    description:
      'true → notif-svc was asked to email the digest; false → see `reason` for why we skipped (e.g., no manager recipients, no telemetry that day, feature flag off).',
  })
  emitted!: boolean;

  @ApiProperty({
    example: 4,
    description:
      'Number of manager/admin recipients that the org currently exposes (the actual emails are sent asynchronously by notif-svc and gated by per-user notification preferences).',
  })
  recipients!: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Only present when `emitted = true`. Indicates whether a PDF was attached to the manager email.',
  })
  pdfAttached?: boolean;

  @ApiPropertyOptional({
    enum: [
      'feature_flag_disabled',
      'already_emitted',
      'no_recipients',
      'no_data',
    ],
    example: 'no_data',
    description: 'Only present when `emitted = false`. Explains why the digest was skipped.',
  })
  reason?:
    | 'feature_flag_disabled'
    | 'already_emitted'
    | 'no_recipients'
    | 'no_data';
}

export class TriggerOrgDailyDigestResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TriggerOrgDailyDigestDataDto })
  data!: TriggerOrgDailyDigestDataDto;
}

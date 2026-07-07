import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';
import {
  OrgEntitlementsDto,
  OrgSubscriptionDto,
} from '../../billing/dto/responses.dto';

export class AdminPolicyDataDto {
  @ApiPropertyOptional({ example: true })
  screenshotsEnabled?: boolean;

  @ApiPropertyOptional({ example: 10 })
  intervalMins?: number;

  @ApiPropertyOptional({ example: 30 })
  retentionDays?: number;

  @ApiPropertyOptional({ example: 5 })
  idleThresholdMins?: number;
}

export class AdminActionDataDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 'Policy updated successfully' })
  message?: string;
}

export class AdminSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    type: AdminPolicyDataDto,
    description: 'Admin payload for single-item endpoints.',
  })
  data!: AdminPolicyDataDto;
}

export class AdminActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AdminActionDataDto })
  data!: AdminActionDataDto;
}

export class AdminCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [AdminPolicyDataDto] })
  data!: AdminPolicyDataDto[];
}

export class AdminPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [AdminPolicyDataDto] })
  data!: AdminPolicyDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

// ─── Super Admin — tenant management ─────────────────────────────────────────

export class TenantOrgDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  id!: string;

  @ApiProperty({ example: 'Acme Corp' })
  name!: string;

  @ApiProperty({ example: 'acme' })
  slug!: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/logos/acme.png' })
  logoUrl?: string | null;

  @ApiProperty({ example: 'team' })
  plan!: string;

  @ApiProperty({ example: 50 })
  maxUsers!: number;

  @ApiProperty({ example: 'UTC' })
  timezone!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({
    example: 'shared',
    enum: ['shared', 'dedicated_schema', 'dedicated_instance', 'on_prem'],
  })
  tenantTier!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  dbConnectionKey?: string | null;

  @ApiPropertyOptional({ example: 'portal.acme.com', nullable: true })
  customDomain?: string | null;

  @ApiPropertyOptional({ example: '2026-01-15T10:00:00.000Z' })
  createdAt?: string;

  @ApiPropertyOptional({ example: '2026-03-01T12:00:00.000Z' })
  updatedAt?: string;

  @ApiPropertyOptional({ example: 18, description: 'Present on GET /orgs/:orgId only' })
  userCount?: number;
}

export class TenantDetailDataDto {
  @ApiProperty({ type: TenantOrgDto })
  org!: TenantOrgDto;

  @ApiPropertyOptional({
    type: OrgSubscriptionDto,
    description: 'Raw subscription record, or free-plan entitlements if no subscription exists',
  })
  subscription!: OrgSubscriptionDto | OrgEntitlementsDto | null;

  @ApiPropertyOptional({
    type: OrgEntitlementsDto,
    description: 'Resolved feature entitlements for the org',
  })
  entitlements!: OrgEntitlementsDto | null;
}

export class SystemStatsDto {
  @ApiProperty({ example: 128 })
  totalOrgs!: number;

  @ApiProperty({ example: 1540 })
  totalUsers!: number;

  @ApiProperty({ example: 42 })
  activeSessionsNow!: number;

  @ApiProperty({ example: 86400.5, description: 'Process uptime in seconds' })
  uptime!: number;
}

export class BackfillDailyReportsResultDto {
  @ApiProperty({ example: 120 })
  succeeded!: number;

  @ApiProperty({ example: 2 })
  failed!: number;

  @ApiPropertyOptional({ example: ['user-uuid:2026-03-01'] })
  errors?: string[];
}

export class AgentVersionPublishedDto {
  @ApiProperty({ example: '2.4.1' })
  version!: string;

  @ApiProperty({ example: true })
  published!: boolean;
}

export class TenantCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TenantOrgDto] })
  data!: TenantOrgDto[];
}

export class TenantPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TenantOrgDto] })
  data!: TenantOrgDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

export class TenantDetailResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TenantDetailDataDto })
  data!: TenantDetailDataDto;
}

export class TenantOrgResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TenantOrgDto })
  data!: TenantOrgDto;
}

export class SystemStatsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SystemStatsDto })
  data!: SystemStatsDto;
}

export class BackfillDailyReportsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: BackfillDailyReportsResultDto })
  data!: BackfillDailyReportsResultDto;
}

export class AgentVersionPublishedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentVersionPublishedDto })
  data!: AgentVersionPublishedDto;
}

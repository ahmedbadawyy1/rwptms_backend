import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApiPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 25 })
  limit!: number;

  @ApiProperty({ example: 123 })
  total!: number;

  @ApiProperty({ example: 5 })
  totalPages!: number;

  @ApiProperty({ example: true })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;
}

export class ApiSuccessEnvelopeDto {
  @ApiProperty({ example: true })
  success!: true;

  @ApiPropertyOptional({ type: ApiPaginationMetaDto })
  meta?: ApiPaginationMetaDto;

  @ApiPropertyOptional({
    example: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
    description: 'Echoed request id (when gateway middleware provides one).',
  })
  request_id?: string;
}

export class ApiErrorDetailDto {
  @ApiProperty({
    example: 'VALIDATION_ERROR',
    description:
      'Machine-readable error code (stable contract for clients).',
  })
  code!: string;

  @ApiProperty({
    example: 'Invalid request payload',
    description:
      'Human-readable error message. Varies by endpoint and failure type.',
  })
  message!: string;

  @ApiPropertyOptional({
    example: { field: 'email', rule: 'isEmail' },
    description: 'Optional structured error details.',
  })
  details?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
    description: 'Request id (when available).',
  })
  request_id?: string;
}

/** Returned when `@RequiresFeature()` blocks access (HTTP 403). */
export class EntitlementErrorDetailDto extends ApiErrorDetailDto {
  @ApiPropertyOptional({
    example: 'monitor.agent',
    description: 'Feature key that was required but not enabled.',
  })
  feature?: string;

  @ApiPropertyOptional({
    example: 'https://portal.taskio.digital/billing/upgrade',
    description: 'Link for the client to show an upgrade CTA.',
  })
  upgradeUrl?: string;
}

export class EntitlementErrorEnvelopeDto {
  @ApiProperty({ example: false })
  success!: false;

  @ApiProperty({ type: EntitlementErrorDetailDto })
  error!: EntitlementErrorDetailDto;
}

export class ApiErrorEnvelopeDto {
  @ApiProperty({ example: false })
  success!: false;

  @ApiProperty({ type: ApiErrorDetailDto })
  error!: ApiErrorDetailDto;
}


import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';

export class GdprDeleteRequestDto {
  @ApiProperty({
    example: true,
    description:
      'Must be true to confirm irreversible org deletion request. ' +
      'Deletion requires platform operator approval (GDPR right to erasure).',
  })
  @IsBoolean()
  confirm!: boolean;
}

export class GdprExportJobDto {
  @ApiProperty({ example: 'export-9e1d7c18-1710892800000' })
  jobId!: string;

  @ApiProperty({ example: 'queued', enum: ['queued', 'processing', 'ready', 'failed'] })
  status!: string;

  @ApiProperty({
    example: 'GDPR export queued — download link will be emailed when ready',
  })
  message!: string;
}

export class GdprDeleteJobDto {
  @ApiProperty({ example: 'pending_approval' })
  status!: string;

  @ApiProperty({
    example: 'Deletion request submitted — platform operator will review within 30 days',
  })
  message!: string;
}

export class GdprExportResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: GdprExportJobDto })
  data!: GdprExportJobDto;
}

export class GdprDeleteResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: GdprDeleteJobDto })
  data!: GdprDeleteJobDto;
}

export class SsoConfigDto {
  @ApiProperty({ example: false })
  enabled!: boolean;

  @ApiProperty({
    example: 'SSO/SAML configuration available on Enterprise plan — contact sales',
  })
  message!: string;
}

export class CustomDomainDto {
  @ApiPropertyOptional({ example: null, nullable: true })
  customDomain!: string | null;

  @ApiProperty({
    example: 'not_configured',
    enum: ['not_configured', 'pending_dns', 'active'],
  })
  status!: string;
}

export class SsoConfigResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SsoConfigDto })
  data!: SsoConfigDto;
}

export class CustomDomainResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: CustomDomainDto })
  data!: CustomDomainDto;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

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

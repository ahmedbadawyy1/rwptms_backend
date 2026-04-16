import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class TimeSessionDataDto {
  @ApiProperty({ example: 'a1b2c3d4-1111-2222-3333-444455556666' })
  workSessionId!: string;

  @ApiPropertyOptional({ example: '2026-04-17T08:00:00.000Z' })
  checkedInAt?: string;

  @ApiPropertyOptional({ example: '2026-04-17T16:00:00.000Z' })
  checkedOutAt?: string;

  @ApiPropertyOptional({ example: 8 })
  totalHours?: number;
}

export class TimeActionDataDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 'Operation completed successfully' })
  message?: string;
}

export class TimeSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    type: TimeSessionDataDto,
    description: 'Time/session payload for single-item endpoints.',
  })
  data!: TimeSessionDataDto;
}

export class TimeActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TimeActionDataDto })
  data!: TimeActionDataDto;
}

export class TimeCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TimeSessionDataDto] })
  data!: TimeSessionDataDto[];
}

export class TimePaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TimeSessionDataDto] })
  data!: TimeSessionDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

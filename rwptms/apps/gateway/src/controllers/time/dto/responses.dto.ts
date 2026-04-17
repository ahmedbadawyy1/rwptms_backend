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

export class TimeActiveCheckinDataDto {
  @ApiProperty({ example: 'a1b2c3d4-1111-2222-3333-444455556666' })
  workSessionId!: string;

  @ApiProperty({ example: 'f4e73e9c-f3ce-46f7-9e69-f9b9ce09d90f' })
  userId!: string;

  @ApiProperty({ example: '3aecc847-7d33-4c9d-9d26-63feefde366f' })
  organizationId!: string;

  @ApiProperty({ example: 'active' })
  status!: string;

  @ApiProperty({ example: '2026-04-17T08:00:00.000Z' })
  checkedInAt!: string;

  @ApiPropertyOptional({ example: 'shf_123' })
  shiftId?: string | null;

  @ApiPropertyOptional({ example: 'Morning Shift' })
  shiftName?: string | null;

  @ApiPropertyOptional({ example: 30.0444 })
  checkInLat?: number | null;

  @ApiPropertyOptional({ example: 31.2357 })
  checkInLng?: number | null;

  @ApiPropertyOptional({ example: 'accepted' })
  locationValidationStatus?: string | null;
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

export class TimeActiveCheckinsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TimeActiveCheckinDataDto] })
  data!: TimeActiveCheckinDataDto[];
}

export class TimePaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TimeSessionDataDto] })
  data!: TimeSessionDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

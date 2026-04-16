import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class ReportDataDto {
  @ApiPropertyOptional({ example: '2026-04-17' })
  date?: string;

  @ApiPropertyOptional({ example: 82 })
  productivityScore?: number;

  @ApiPropertyOptional({ example: true })
  success?: boolean;
}

export class ReportSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: ReportDataDto })
  data!: ReportDataDto;
}

export class ReportCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ReportDataDto] })
  data!: ReportDataDto[];
}

export class ReportPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ReportDataDto] })
  data!: ReportDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


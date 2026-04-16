import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class ScreenshotDataDto {
  @ApiPropertyOptional({ example: 'shot_123' })
  id?: string;

  @ApiPropertyOptional({ example: 'screenshots/org/u/2026-04-17/1.webp' })
  path?: string;

  @ApiPropertyOptional({ example: '2026-04-17T08:00:00.000Z' })
  capturedAt?: string;

  @ApiPropertyOptional({ example: true })
  success?: boolean;
}

export class ScreenshotSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: ScreenshotDataDto })
  data!: ScreenshotDataDto;
}

export class ScreenshotCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ScreenshotDataDto] })
  data!: ScreenshotDataDto[];
}

export class ScreenshotPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ScreenshotDataDto] })
  data!: ScreenshotDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


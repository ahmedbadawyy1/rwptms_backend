import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class CommDataDto {
  @ApiPropertyOptional({ example: 'f8fb87e8-8b12-43e6-8e76-0f4f8fa675bf' })
  id?: string;

  @ApiPropertyOptional({ example: 'general' })
  name?: string;

  @ApiPropertyOptional({ example: 'direct' })
  type?: string;

  @ApiPropertyOptional({ example: true })
  success?: boolean;
}

export class CommSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: CommDataDto })
  data!: CommDataDto;
}

export class CommCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [CommDataDto] })
  data!: CommDataDto[];
}

export class CommPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [CommDataDto] })
  data!: CommDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


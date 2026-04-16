import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class NotificationDataDto {
  @ApiPropertyOptional({ example: 'notif_123' })
  id?: string;

  @ApiPropertyOptional({ example: 'You have a new mention' })
  title?: string;

  @ApiPropertyOptional({ example: false })
  read?: boolean;

  @ApiPropertyOptional({ example: true })
  success?: boolean;
}

export class NotificationSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotificationDataDto })
  data!: NotificationDataDto;
}

export class NotificationCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [NotificationDataDto] })
  data!: NotificationDataDto[];
}

export class NotificationPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [NotificationDataDto] })
  data!: NotificationDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


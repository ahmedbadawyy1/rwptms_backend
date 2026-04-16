import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class AgentDataDto {
  @ApiPropertyOptional({ example: 'registered' })
  status?: string;

  @ApiPropertyOptional({ example: 'a1b2c3d4-1111-2222-3333-444455556666' })
  workSessionId?: string;

  @ApiPropertyOptional({ example: true })
  success?: boolean;
}

export class AgentSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentDataDto })
  data!: AgentDataDto;
}

export class AgentPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [AgentDataDto] })
  data!: AgentDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


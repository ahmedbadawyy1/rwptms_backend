import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class AgentRegisterDataDto {
  @ApiProperty({ example: 'registered' })
  status!: string;

  @ApiProperty({
    example: 'a1b2c3d4-1111-2222-3333-444455556666',
    description: 'Current active session id, when one exists.',
    nullable: true,
  })
  workSessionId!: string | null;
}

export class AgentConfigDataDto {
  @ApiProperty({ example: true })
  trackingEnabled!: boolean;

  @ApiProperty({ example: 30 })
  heartbeatIntervalSecs!: number;

  @ApiProperty({ example: 120 })
  batchFlushIntervalSecs!: number;
}

export class AgentSessionSyncDataDto {
  @ApiProperty({ example: false })
  hasActiveSession!: boolean;

  @ApiPropertyOptional({
    example: 'a1b2c3d4-1111-2222-3333-444455556666',
    nullable: true,
  })
  workSessionId?: string | null;
}

export class AgentActivityBatchDataDto {
  @ApiProperty({ example: true })
  accepted!: boolean;

  @ApiProperty({ example: 42 })
  processedCount!: number;
}

export class AgentHeartbeatDataDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiPropertyOptional({
    example: 'a1b2c3d4-1111-2222-3333-444455556666',
    nullable: true,
  })
  workSessionId?: string | null;
}

export class AgentRegisterResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentRegisterDataDto })
  data!: AgentRegisterDataDto;
}

export class AgentConfigResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentConfigDataDto })
  data!: AgentConfigDataDto;
}

export class AgentSessionSyncResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentSessionSyncDataDto })
  data!: AgentSessionSyncDataDto;
}

export class AgentActivityBatchResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentActivityBatchDataDto })
  data!: AgentActivityBatchDataDto;
}

export class AgentHeartbeatResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentHeartbeatDataDto })
  data!: AgentHeartbeatDataDto;
}

export class AgentPresenceOfflineDataDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiProperty({ example: false })
  agentRunning!: boolean;
}

export class AgentPresenceOfflineResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: AgentPresenceOfflineDataDto })
  data!: AgentPresenceOfflineDataDto;
}

export class AgentPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [AgentRegisterDataDto] })
  data!: AgentRegisterDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}


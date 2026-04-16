import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class TaskDataDto {
  @ApiProperty({ example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  id!: string;

  @ApiProperty({ example: 'Implement OAuth callback validation' })
  title!: string;

  @ApiPropertyOptional({ example: 'in_progress' })
  status?: string;

  @ApiPropertyOptional({ example: 'high' })
  priority?: string;

  @ApiPropertyOptional({ example: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f' })
  projectId?: string;

  @ApiPropertyOptional({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  assigneeId?: string | null;

  @ApiPropertyOptional({ example: '2026-04-17T08:00:00.000Z' })
  updatedAt?: string;
}

export class TaskActionDataDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 'Task updated successfully' })
  message?: string;
}

export class TaskSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    type: TaskDataDto,
    description: 'Task payload for single-item endpoints.',
  })
  data!: TaskDataDto;
}

export class TaskActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TaskActionDataDto })
  data!: TaskActionDataDto;
}

export class TaskCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TaskDataDto] })
  data!: TaskDataDto[];
}

export class TaskPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TaskDataDto] })
  data!: TaskDataDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class ProjectDataDto {
  @ApiProperty({ example: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f' })
  id!: string;

  @ApiProperty({ example: 'Website Redesign' })
  name!: string;

  @ApiPropertyOptional({ example: 'active' })
  status?: string;

  @ApiPropertyOptional({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  orgId?: string;

  @ApiPropertyOptional({ example: '2026-04-17T08:00:00.000Z' })
  createdAt?: string;

  @ApiPropertyOptional({ example: '2026-04-20' })
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-06-30' })
  targetDate?: string;

  @ApiPropertyOptional({
    example: 6,
    description: 'Number of members assigned to this project.',
  })
  memberCount?: number;
}

export class ProjectActionDataDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 'Project updated successfully' })
  message?: string;
}

export class ProjectSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    type: ProjectDataDto,
    description: 'Project payload for single-item endpoints.',
  })
  data!: ProjectDataDto;
}

export class ProjectActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: ProjectActionDataDto })
  data!: ProjectActionDataDto;
}

export class ProjectCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ProjectDataDto] })
  data!: ProjectDataDto[];
}

export class ProjectListMetaDto extends ApiPaginationMetaDto {
  @ApiProperty({
    example: 5.25,
    description:
      'Average team size (member count) across the projects in the current response page.',
  })
  avgTeamSize!: number;
}

export class ProjectPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [ProjectDataDto] })
  data!: ProjectDataDto[];

  @ApiProperty({ type: ProjectListMetaDto })
  declare meta: ProjectListMetaDto;
}

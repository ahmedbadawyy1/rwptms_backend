import { IsArray, IsObject, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BulkTaskUpdatesDto {
  @ApiPropertyOptional({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f', nullable: true })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ example: 'in_progress' })
  @IsOptional()
  status?: string;

  @ApiPropertyOptional({ example: '9f97077b-f83d-4798-adde-cc2ba4e95a38', nullable: true })
  @IsOptional()
  @IsUUID()
  sprintId?: string | null;
}

export class BulkUpdateTasksDto {
  @ApiProperty({
    example: [
      '11111111-2222-3333-4444-555555555555',
      '66666666-7777-8888-9999-aaaaaaaaaaaa',
    ],
  })
  @IsArray()
  @IsUUID('4', { each: true })
  issueIds!: string[];

  @ApiProperty({ type: BulkTaskUpdatesDto })
  @IsObject()
  @ValidateNested()
  @Type(() => BulkTaskUpdatesDto)
  updates!: BulkTaskUpdatesDto;
}

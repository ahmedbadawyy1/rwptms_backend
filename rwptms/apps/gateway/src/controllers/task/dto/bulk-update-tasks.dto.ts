import { IsArray, IsObject, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class BulkTaskUpdatesDto {
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @IsOptional()
  status?: string;

  @IsOptional()
  @IsUUID()
  sprintId?: string | null;
}

export class BulkUpdateTasksDto {
  @IsArray()
  @IsUUID('4', { each: true })
  issueIds!: string[];

  @IsObject()
  @ValidateNested()
  @Type(() => BulkTaskUpdatesDto)
  updates!: BulkTaskUpdatesDto;
}

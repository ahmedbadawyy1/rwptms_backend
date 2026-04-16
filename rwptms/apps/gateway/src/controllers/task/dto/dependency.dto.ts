import { IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Body for POST /v1/tasks/:id/dependencies — send either field (same UUID). */
export class AddDependencyDto {
  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    description: 'Issue this task depends on (cannot proceed until done).',
  })
  @ValidateIf((o: AddDependencyDto) => !o.dependsOnTaskId)
  @IsUUID()
  dependsOnId?: string;

  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    description: 'Alias of dependsOnId (send either one).',
  })
  @ValidateIf((o: AddDependencyDto) => !o.dependsOnId)
  @IsUUID()
  dependsOnTaskId?: string;
}

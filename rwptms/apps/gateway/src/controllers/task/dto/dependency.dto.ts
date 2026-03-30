import { IsOptional, IsUUID, ValidateIf } from 'class-validator';

/** Body for POST /v1/tasks/:id/dependencies — send either field (same UUID). */
export class AddDependencyDto {
  @ValidateIf((o: AddDependencyDto) => !o.dependsOnTaskId)
  @IsUUID()
  dependsOnId?: string;

  @ValidateIf((o: AddDependencyDto) => !o.dependsOnId)
  @IsUUID()
  dependsOnTaskId?: string;
}

import { IsUUID } from 'class-validator';

export class AddDependencyDto {
  @IsUUID()
  dependsOnId!: string;
}

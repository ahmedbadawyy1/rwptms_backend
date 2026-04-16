import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class CreateCommentDto {
  @ApiProperty({
    example: 'Please split this into two subtasks for backend/frontend.',
    minLength: 1,
  })
  @IsString()
  @MinLength(1)
  content!: string;
}

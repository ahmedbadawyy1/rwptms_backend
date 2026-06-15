import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateNotionCommentDto {
  @ApiProperty({
    example: 'Please review section 2 before Friday.',
    minLength: 1,
  })
  @IsString()
  @MinLength(1)
  body!: string;

  @ApiPropertyOptional({
    example: 'f1e2d3c4-b5a6-7890-fedc-ba0987654321',
    nullable: true,
    description: 'Reply to an existing comment.',
  })
  @IsOptional()
  @IsUUID()
  parentCommentId?: string | null;
}

export class UpdateNotionCommentDto {
  @ApiProperty({ example: 'Updated: please review section 2 and 3.' })
  @IsString()
  @MinLength(1)
  body!: string;
}

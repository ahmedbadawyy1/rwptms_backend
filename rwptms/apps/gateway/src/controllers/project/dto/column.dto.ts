import {
  IsArray,
  IsBoolean,
  IsHexColor,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateColumnDto {
  @ApiProperty({ example: 'In Progress', minLength: 1 })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({ example: '#f59e0b' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({
    example: 1,
    description: 'Optional insertion index in board columns.',
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  position?: number;
}

export class ReorderColumnsDto {
  @ApiProperty({
    example: [
      '11111111-2222-3333-4444-555555555555',
      '66666666-7777-8888-9999-aaaaaaaaaaaa',
    ],
    description: 'Full ordered list of column ids.',
  })
  @IsArray()
  @IsUUID('4', { each: true })
  columnIds!: string[];
}

export class UpdateColumnDto {
  @ApiPropertyOptional({ example: 'Review' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional({ example: '#8b5cf6' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Marks column as done/completed column.',
  })
  @IsOptional()
  @IsBoolean()
  isDoneCol?: boolean;
}

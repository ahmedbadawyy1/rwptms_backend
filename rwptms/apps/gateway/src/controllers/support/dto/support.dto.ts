import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';

// ─── Requests ───────────────────────────────────────────────────────────────

export class CreateSupportTicketDto {
  @ApiProperty({ example: 'Cannot upgrade plan — checkout fails', maxLength: 255 })
  @IsString()
  @MinLength(3)
  subject!: string;

  @ApiProperty({
    example: 'When I click Upgrade, Stripe checkout returns an error after redirect.',
    description: 'Initial message body (also stored as first ticket message)',
  })
  @IsString()
  @MinLength(10)
  body!: string;

  @ApiPropertyOptional({
    example: 'billing',
    enum: ['billing', 'technical', 'account', 'other'],
    default: 'other',
  })
  @IsOptional()
  @IsEnum(['billing', 'technical', 'account', 'other'])
  category?: string;

  @ApiPropertyOptional({
    example: 'normal',
    enum: ['low', 'normal', 'high', 'urgent'],
    default: 'normal',
  })
  @IsOptional()
  @IsEnum(['low', 'normal', 'high', 'urgent'])
  priority?: string;
}

export class AddSupportMessageDto {
  @ApiProperty({ example: 'We tried again after clearing cache — same error.' })
  @IsString()
  @MinLength(1)
  body!: string;
}

// ─── Responses ──────────────────────────────────────────────────────────────

export class SupportTicketMessageDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'customer', enum: ['customer', 'operator'] })
  authorType!: string;

  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  authorId!: string;

  @ApiProperty({ example: 'Checkout fails with 503 after redirect.' })
  body!: string;

  @ApiProperty({ example: '2026-03-20T10:15:00.000Z' })
  createdAt!: string | Date;
}

export class SupportTicketDto {
  @ApiProperty({ example: 'c4d5e6f7-8a9b-0c1d-2e3f-4a5b6c7d8e9f' })
  id!: string;

  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  orgId!: string;

  @ApiProperty({ example: 'f1e2d3c4-b5a6-9788-7654-3210fedcba98' })
  submitterUserId!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  assignedOperatorId!: string | null;

  @ApiProperty({ example: 'Cannot upgrade plan' })
  subject!: string;

  @ApiProperty({ example: 'billing', enum: ['billing', 'technical', 'account', 'other'] })
  category!: string;

  @ApiProperty({ example: 'normal', enum: ['low', 'normal', 'high', 'urgent'] })
  priority!: string;

  @ApiProperty({
    example: 'open',
    enum: ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'],
  })
  status!: string;

  @ApiProperty({ example: '2026-03-20T10:00:00.000Z' })
  createdAt!: string | Date;

  @ApiProperty({ example: '2026-03-20T10:15:00.000Z' })
  updatedAt!: string | Date;

  @ApiPropertyOptional({ example: null, nullable: true })
  resolvedAt!: string | Date | null;

  @ApiPropertyOptional({ type: [SupportTicketMessageDto] })
  messages?: SupportTicketMessageDto[];
}

export class SupportTicketListDto {
  @ApiProperty({ type: [SupportTicketDto] })
  items!: SupportTicketDto[];

  @ApiProperty({ example: 3 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 50 })
  limit!: number;
}

export class SupportTicketResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SupportTicketDto })
  data!: SupportTicketDto;
}

export class SupportTicketListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SupportTicketListDto })
  data!: SupportTicketListDto;
}

export class SupportMessageResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SupportTicketMessageDto })
  data!: SupportTicketMessageDto;
}

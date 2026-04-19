import { ApiProperty } from '@nestjs/swagger';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';

export class ActivityLogItemDto {
  @ApiProperty({ example: '8f7a69eb-487c-4f50-bb25-df4ea5fb55c0' })
  id!: string;

  @ApiProperty({ example: '65f8f389-8f5b-4bc6-a59e-d2db23a2e81a' })
  userId!: string;

  @ApiProperty({ example: 'Slack' })
  appName!: string;

  @ApiProperty({ example: 'Project sync' })
  windowTitle!: string | null;

  @ApiProperty({ example: 'https://mail.google.com', nullable: true })
  activeTabUrl!: string | null;

  @ApiProperty({ example: 'active', enum: ['active', 'idle'] })
  activityType!: 'active' | 'idle';

  @ApiProperty({
    example: 'productive',
    enum: ['uncategorized', 'productive', 'unproductive', 'neutral'],
  })
  appCategory!: 'uncategorized' | 'productive' | 'unproductive' | 'neutral';

  @ApiProperty({ example: '2026-04-19T09:00:00.000Z' })
  startedAt!: string;

  @ApiProperty({ example: '2026-04-19T09:05:00.000Z', nullable: true })
  endedAt!: string | null;

  @ApiProperty({ example: 300, nullable: true })
  durationSecs!: number | null;
}

export class ActivityTodayDataDto {
  @ApiProperty({
    description: 'Activity logs grouped by local hour ISO timestamp key.',
    example: {
      '2026-04-19T09:00:00.000+02:00': [
        {
          id: '8f7a69eb-487c-4f50-bb25-df4ea5fb55c0',
          userId: '65f8f389-8f5b-4bc6-a59e-d2db23a2e81a',
          appName: 'Slack',
          windowTitle: 'Project sync',
          activeTabUrl: null,
          activityType: 'active',
          appCategory: 'productive',
          startedAt: '2026-04-19T07:00:00.000Z',
          endedAt: '2026-04-19T07:05:00.000Z',
          durationSecs: 300,
        },
      ],
    },
    additionalProperties: { type: 'array', items: { type: 'object' } },
  })
  byHour!: Record<string, ActivityLogItemDto[]>;
}

export class ActivityTodayResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: ActivityTodayDataDto })
  data!: ActivityTodayDataDto;
}

export class AppUsageItemDto {
  @ApiProperty({ example: 'Google Chrome' })
  appName!: string;

  @ApiProperty({ example: 5400 })
  totalSecs!: number;
}

export class ActivityAppUsageResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [AppUsageItemDto] })
  data!: AppUsageItemDto[];
}

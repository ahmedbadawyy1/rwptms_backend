import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Meeting } from '../entities';
import { MeetingService } from './meeting.service';

@Injectable()
export class MeetingRecurrenceCronService {
  private readonly logger = new Logger(MeetingRecurrenceCronService.name);

  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    private readonly meetingService: MeetingService,
  ) {}

  /** Daily at 02:30 UTC — keep the upcoming occurrence window filled. */
  @Cron('30 2 * * *')
  async spawnUpcomingOccurrences(): Promise<void> {
    const anchors = await this.meetingRepo.find({
      where: {
        recurrenceRule: Not(IsNull()),
        // Series anchors: series_id equals id
      },
    });

    let spawned = 0;
    for (const anchor of anchors) {
      if (!anchor.seriesId || anchor.seriesId !== anchor.id) continue;
      if (anchor.status === 'cancelled') continue;
      try {
        spawned += await this.meetingService.ensureSeriesOccurrences(anchor.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Recurrence spawn failed for series ${anchor.id}: ${msg}`,
        );
      }
    }

    if (spawned > 0) {
      this.logger.log(`Spawned ${spawned} recurring meeting occurrence(s)`);
    }
  }
}

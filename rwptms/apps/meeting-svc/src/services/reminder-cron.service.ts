import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { MeetingService } from './meeting.service';

@Injectable()
export class ReminderCronService {
  private readonly logger = new Logger(ReminderCronService.name);

  constructor(private readonly meetingService: MeetingService) {}

  @Cron('* * * * *')
  async handleMeetingReminders(): Promise<void> {
    try {
      const count = await this.meetingService.processReminders();
      if (count > 0) {
        this.logger.log(`Sent reminders for ${count} meeting(s)`);
      }
    } catch (err) {
      this.logger.warn(
        `Meeting reminder cron failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

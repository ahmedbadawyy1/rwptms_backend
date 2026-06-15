import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Cron } from '@nestjs/schedule';
import { ClientProxy } from '@nestjs/microservices';
import { Block, Page } from '../entities';

@Injectable()
export class ReminderCronService {
  private readonly logger = new Logger(ReminderCronService.name);

  constructor(
    @InjectRepository(Block)
    private readonly blockRepo: Repository<Block>,
    @InjectRepository(Page)
    private readonly pageRepo: Repository<Page>,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  @Cron('*/5 * * * *')
  async processDueReminders() {
    const now = new Date().toISOString();
    const blocks = await this.blockRepo
      .createQueryBuilder('b')
      .where('b.type = :type', { type: 'todo' })
      .andWhere("b.content->>'reminderAt' IS NOT NULL")
      .andWhere("b.content->>'reminderAt' <= :now", { now })
      .andWhere("b.content->>'reminderSentAt' IS NULL")
      .andWhere(
        "(b.content->>'checked' IS NULL OR b.content->>'checked' = 'false')",
      )
      .getMany();

    for (const block of blocks) {
      try {
        const page = await this.pageRepo.findOne({
          where: { id: block.pageId },
        });
        if (!page) continue;

        const content = block.content ?? {};
        this.eventClient.emit('notion.todo_reminder_due', {
          userId: page.ownerId,
          orgId: page.organizationId,
          pageId: page.id,
          blockId: block.id,
          pageTitle: page.title,
          taskText: String(content.text ?? 'Task'),
          reminderAt: content.reminderAt,
          dueAt: content.dueAt ?? null,
        });

        block.content = {
          ...content,
          reminderSentAt: new Date().toISOString(),
        };
        await this.blockRepo.save(block);
      } catch (err) {
        this.logger.warn(
          `Failed reminder for block ${block.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}

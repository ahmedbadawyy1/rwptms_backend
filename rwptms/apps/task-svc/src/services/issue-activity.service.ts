import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IssueActivity } from '../entities/issue-activity.entity';

@Injectable()
export class IssueActivityService {
  constructor(
    @InjectRepository(IssueActivity)
    private readonly repo: Repository<IssueActivity>,
  ) {}

  async listForIssue(
    issueId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ rows: IssueActivity[]; total: number }> {
    const take = Math.min(Math.max(1, limit), 200);
    const skip = Math.max(0, offset);
    const total = await this.repo.count({ where: { issueId } });
    const rows = await this.repo.find({
      where: { issueId },
      order: { createdAt: 'DESC' },
      take,
      skip,
    });
    return { rows, total };
  }

  async record(
    issueId: string,
    actorUserId: string,
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<void> {
    const row = this.repo.create({
      issueId,
      actorUserId,
      action,
      payload,
    });
    await this.repo.save(row);
  }
}

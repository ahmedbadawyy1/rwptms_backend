import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * Atomic per-project issue number allocation (§15 — RWPT-42).
 * Uses INSERT … ON CONFLICT DO UPDATE … RETURNING (single-statement, row-locked).
 */
@Injectable()
export class IssueSequenceService {
  constructor(private readonly dataSource: DataSource) {}

  async allocateNextNumber(projectId: string): Promise<number> {
    const rows = await this.dataSource.query<
      Array<{ last_number: number }>
    >(
      `INSERT INTO issue_sequences (project_id, last_number)
       VALUES ($1, 1)
       ON CONFLICT (project_id)
       DO UPDATE SET last_number = issue_sequences.last_number + 1
       RETURNING last_number`,
      [projectId],
    );
    return Number(rows[0]?.last_number ?? 1);
  }
}

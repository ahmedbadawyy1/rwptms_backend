import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { KanbanColumn } from '../entities/kanban-column.entity';

@Injectable()
export class ColumnService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(KanbanColumn)
    private readonly columnRepo: Repository<KanbanColumn>,
  ) {}

  async reorderColumns(
    projectId: string,
    boardId: string | null,
    columnIds: string[],
  ): Promise<KanbanColumn[]> {
    const existing = await this.columnRepo.find({
      where: boardId ? { projectId, boardId } : { projectId },
      order: { position: 'ASC' },
    });
    if (existing.length !== columnIds.length) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Column list mismatch',
      });
    }

    const existingIds = new Set(existing.map((c) => c.id));
    for (const id of columnIds) {
      if (!existingIds.has(id)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid column id in reorder payload',
        });
      }
    }

    try {
      await this.dataSource.transaction(async (manager) => {
        // Phase 1: move all targeted rows away from constrained range
        // to avoid transient unique(project_id, position) collisions.
        for (let i = 0; i < columnIds.length; i++) {
          await manager.update(
            KanbanColumn,
            boardId ? { id: columnIds[i], projectId, boardId } : { id: columnIds[i], projectId },
            { position: 10_000 + i + 1 },
          );
        }

        // Phase 2: apply final 1..N positions in requested order.
        for (let i = 0; i < columnIds.length; i++) {
          await manager.update(
            KanbanColumn,
            boardId ? { id: columnIds[i], projectId, boardId } : { id: columnIds[i], projectId },
            { position: i + 1 },
          );
        }
      });
    } catch (error) {
      if (error instanceof QueryFailedError) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Unable to reorder columns with provided order',
        });
      }
      throw error;
    }

    return this.columnRepo.find({
      where: boardId ? { projectId, boardId } : { projectId },
      order: { position: 'ASC' },
    });
  }
}

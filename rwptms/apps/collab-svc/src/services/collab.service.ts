import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { LessThan, Repository } from 'typeorm';
import { Whiteboard } from '../entities/whiteboard.entity';
import { LiveDocMeta } from '../entities/live-doc-meta.entity';

/** In-memory live doc content keyed by meetingId (purged on demand). */
const liveDocMemory = new Map<string, string>();
const whiteboardMemory = new Map<string, string>();

@Injectable()
export class CollabService {
  private readonly logger = new Logger(CollabService.name);

  constructor(
    @InjectRepository(Whiteboard)
    private readonly whiteboardRepo: Repository<Whiteboard>,
    @InjectRepository(LiveDocMeta)
    private readonly liveDocRepo: Repository<LiveDocMeta>,
  ) {}

  async createWhiteboard(input: {
    meetingId: string;
    organizationId: string;
    createdBy: string;
  }): Promise<Record<string, unknown>> {
    const existing = await this.whiteboardRepo.findOne({
      where: { meetingId: input.meetingId },
    });
    if (existing) {
      return this.serializeWhiteboard(existing);
    }
    const row = await this.whiteboardRepo.save(
      this.whiteboardRepo.create({
        meetingId: input.meetingId,
        organizationId: input.organizationId,
        createdBy: input.createdBy,
        snapshotJson: JSON.stringify({ shapes: [] }),
      }),
    );
    whiteboardMemory.set(row.id, row.snapshotJson ?? '{"shapes":[]}');
    return this.serializeWhiteboard(row);
  }

  async getWhiteboard(input: {
    whiteboardId: string;
    organizationId: string;
  }): Promise<Record<string, unknown>> {
    const row = await this.whiteboardRepo.findOne({
      where: {
        id: input.whiteboardId,
        organizationId: input.organizationId,
      },
    });
    if (!row) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Whiteboard not found' });
    }
    const mem = whiteboardMemory.get(row.id);
    if (mem) row.snapshotJson = mem;
    return this.serializeWhiteboard(row);
  }

  async saveWhiteboardSnapshot(
    whiteboardId: string,
    snapshotJson: string,
  ): Promise<void> {
    whiteboardMemory.set(whiteboardId, snapshotJson);
    await this.whiteboardRepo.update(whiteboardId, {
      snapshotJson,
      lastUpdatedAt: new Date(),
    });
  }

  getWhiteboardSnapshot(whiteboardId: string): string {
    return whiteboardMemory.get(whiteboardId) ?? '{"shapes":[]}';
  }

  async ensureLiveDoc(input: {
    meetingId: string;
    organizationId: string;
    createdBy?: string;
  }): Promise<LiveDocMeta> {
    let row = await this.liveDocRepo.findOne({
      where: { meetingId: input.meetingId },
    });
    if (!row) {
      row = await this.liveDocRepo.save(
        this.liveDocRepo.create({
          meetingId: input.meetingId,
          organizationId: input.organizationId,
          createdBy: input.createdBy ?? null,
          contentMd: '',
          title: 'Meeting notes',
        }),
      );
    }
    if (!liveDocMemory.has(input.meetingId)) {
      liveDocMemory.set(input.meetingId, row.contentMd ?? '');
    }
    return row;
  }

  getLiveDocContent(meetingId: string): string {
    return liveDocMemory.get(meetingId) ?? '';
  }

  setLiveDocContent(meetingId: string, content: string): void {
    liveDocMemory.set(meetingId, content);
  }

  async getLiveDoc(input: {
    meetingId: string;
    organizationId: string;
    format?: string;
  }): Promise<Record<string, unknown>> {
    const row = await this.ensureLiveDoc({
      meetingId: input.meetingId,
      organizationId: input.organizationId,
    });
    const content = this.getLiveDocContent(input.meetingId) || row.contentMd || '';
    return {
      id: row.id,
      meetingId: row.meetingId,
      title: row.title,
      content,
      format: 'md',
    };
  }

  async discardLiveDoc(input: {
    meetingId: string;
    organizationId: string;
  }): Promise<{ success: boolean }> {
    liveDocMemory.delete(input.meetingId);
    await this.liveDocRepo.delete({
      meetingId: input.meetingId,
      organizationId: input.organizationId,
    });
    return { success: true };
  }

  async purgeMeeting(input: {
    meetingId: string;
    organizationId: string;
  }): Promise<{ success: boolean }> {
    liveDocMemory.delete(input.meetingId);
    const boards = await this.whiteboardRepo.find({
      where: { meetingId: input.meetingId },
    });
    for (const b of boards) {
      whiteboardMemory.delete(b.id);
      // Persist final snapshot before setting expiry; keep row for 90 days
      if (b.snapshotJson) {
        await this.whiteboardRepo.update(b.id, {
          expiresAt: new Date(Date.now() + 90 * 86_400_000),
        });
      }
    }
    await this.liveDocRepo.delete({ meetingId: input.meetingId });
    this.logger.log(`Purged collab session for meeting ${input.meetingId}`);
    return { success: true };
  }

  async exportOrgData(orgId: string) {
    const whiteboards = await this.whiteboardRepo.find({
      where: { organizationId: orgId },
    });
    const liveDocs = await this.liveDocRepo.find({
      where: { organizationId: orgId },
    });
    return { whiteboards, liveDocs, exportedAt: new Date().toISOString() };
  }

  async deleteOrgData(orgId: string) {
    const boards = await this.whiteboardRepo.find({
      where: { organizationId: orgId },
    });
    for (const b of boards) whiteboardMemory.delete(b.id);
    const docs = await this.liveDocRepo.find({ where: { organizationId: orgId } });
    for (const d of docs) liveDocMemory.delete(d.meetingId);
    await this.whiteboardRepo.delete({ organizationId: orgId });
    await this.liveDocRepo.delete({ organizationId: orgId });
    return { deleted: true, orgId };
  }

  async purgeExpiredWhiteboards(): Promise<number> {
    const expired = await this.whiteboardRepo.find({
      where: { expiresAt: LessThan(new Date()) },
    });
    for (const b of expired) {
      whiteboardMemory.delete(b.id);
      await this.whiteboardRepo.remove(b);
    }
    return expired.length;
  }

  private serializeWhiteboard(row: Whiteboard): Record<string, unknown> {
    return {
      id: row.id,
      meetingId: row.meetingId,
      organizationId: row.organizationId,
      createdBy: row.createdBy,
      snapshotJson: row.snapshotJson,
      lastUpdatedAt: row.lastUpdatedAt?.toISOString?.() ?? null,
      expiresAt: row.expiresAt?.toISOString?.() ?? null,
    };
  }
}

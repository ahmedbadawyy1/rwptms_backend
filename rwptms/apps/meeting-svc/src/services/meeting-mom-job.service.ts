import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Meeting,
  MeetingChatAudit,
  MeetingMinutes,
  MeetingTranscriptSegment,
} from '../entities';
import { MeetingSessionService } from './meeting-session.service';
import { RedisService } from './redis.service';
import { MeetingPollsService } from './meeting-polls.service';

export const MEETING_MOM_QUEUE_KEY = 'meeting:mom:queue';
export const MEETING_MOM_PROCESSING_KEY = 'meeting:mom:processing';
const MOM_STALE_PENDING_MS = 5 * 60_000;
const MOM_MAX_ATTEMPTS = 3;

@Injectable()
export class MeetingMomJobService {
  private readonly logger = new Logger(MeetingMomJobService.name);
  private running = false;

  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingTranscriptSegment)
    private readonly segmentRepo: Repository<MeetingTranscriptSegment>,
    @InjectRepository(MeetingChatAudit)
    private readonly chatAuditRepo: Repository<MeetingChatAudit>,
    @InjectRepository(MeetingMinutes)
    private readonly minutesRepo: Repository<MeetingMinutes>,
    private readonly sessionService: MeetingSessionService,
    private readonly redis: RedisService,
    private readonly pollsService: MeetingPollsService,
  ) {}

  async enqueue(
    meeting: Meeting,
    opts?: { force?: boolean },
  ): Promise<MeetingMinutes> {
    let minutes = await this.minutesRepo.findOne({
      where: { meetingId: meeting.id },
    });
    if (!minutes) {
      minutes = await this.minutesRepo.save(
        this.minutesRepo.create({
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          status: 'pending',
          summary: null,
          decisions: [],
          actionItems: [],
          polls: [],
          questions: [],
        }),
      );
    } else if (minutes.status === 'ready' && !opts?.force) {
      return minutes;
    } else {
      minutes.status = 'pending';
      minutes.failureReason = null;
      minutes = await this.minutesRepo.save(minutes);
    }
    await this.redis.rpush(MEETING_MOM_QUEUE_KEY, `${meeting.id}:0`);
    setImmediate(() => {
      void this.drainQueue();
    });
    return minutes;
  }

  @Cron('*/10 * * * * *')
  async drainQueue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let i = 0; i < 10; i += 1) {
        const raw = await this.redis.lmove(
          MEETING_MOM_QUEUE_KEY,
          MEETING_MOM_PROCESSING_KEY,
        );
        if (!raw) break;
        const [meetingId, attemptRaw] = raw.split(':');
        const attempt = Number(attemptRaw ?? '0') || 0;
        try {
          const result = await this.processMeeting(meetingId);
          if (result?.status === 'failed' && attempt + 1 < MOM_MAX_ATTEMPTS) {
            await this.redis.rpush(
              MEETING_MOM_QUEUE_KEY,
              `${meetingId}:${attempt + 1}`,
            );
          }
        } catch (err) {
          if (attempt + 1 < MOM_MAX_ATTEMPTS) {
            await this.redis.rpush(
              MEETING_MOM_QUEUE_KEY,
              `${meetingId}:${attempt + 1}`,
            );
          }
          this.logger.warn(
            `MoM job ${meetingId} failed: ${(err as Error).message}`,
          );
        } finally {
          await this.redis.lrem(MEETING_MOM_PROCESSING_KEY, 1, raw);
        }
      }
    } catch (err) {
      this.logger.warn(`MoM queue drain failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  @Cron('*/60 * * * * *')
  async rescanStalePending(): Promise<void> {
    const cutoff = new Date(Date.now() - MOM_STALE_PENDING_MS);
    const stale = await this.minutesRepo.find({
      where: { status: 'pending' },
    });
    for (const row of stale) {
      const updatedAt = row.updatedAt ?? row.createdAt;
      if (updatedAt && updatedAt.getTime() > cutoff.getTime()) continue;
      await this.redis.rpush(MEETING_MOM_QUEUE_KEY, `${row.meetingId}:0`);
    }
  }

  async regenerate(meeting: Meeting): Promise<MeetingMinutes> {
    const existing = await this.minutesRepo.findOne({
      where: { meetingId: meeting.id },
    });
    if (existing) {
      existing.status = 'pending';
      existing.failureReason = null;
      await this.minutesRepo.save(existing);
    }
    return this.enqueue(meeting, { force: true });
  }

  async processMeeting(meetingId: string): Promise<MeetingMinutes | null> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    const minutes = await this.minutesRepo.findOne({ where: { meetingId } });
    if (!meeting || !minutes) return minutes;
    try {
      const segments = await this.segmentRepo.find({
        where: { meetingId },
        order: { startMs: 'ASC', createdAt: 'ASC' },
      });
      const chat = await this.loadChatLines(meetingId);
      const transcriptLines = segments.map((row) => {
        const speaker = row.speakerName || row.speakerIdentity;
        return `${speaker}: ${row.text}`;
      });
      const corpus = [...transcriptLines, ...chat];
      minutes.summary = this.buildSummary(meeting.title, corpus);
      minutes.decisions = this.extractMatches(corpus, [
        /\bdecid(?:e|ed|ing)\b/i,
        /\bagreed\b/i,
        /\bdecision\b/i,
      ]);
      minutes.actionItems = this.extractMatches(corpus, [
        /\baction(?: item)?\b/i,
        /\btodo\b/i,
        /\bfollow[- ]?up\b/i,
        /\bwill\b/i,
        /\bneed to\b/i,
        /\bI'll\b/i,
        /\bwe(?:'ll| will)\b/i,
        /\bowner\b/i,
        /\bassign(?:ed|s)?\b/i,
        /\bdue\b/i,
        /\bby (?:monday|tuesday|wednesday|thursday|friday|tomorrow|eod)\b/i,
      ]);
      const engagement = await this.pollsService.exportSnapshot(meetingId);
      minutes.polls = engagement.polls;
      minutes.questions = engagement.questions;
      minutes.status = 'ready';
      minutes.failureReason = null;
      return await this.minutesRepo.save(minutes);
    } catch (err) {
      minutes.status = 'failed';
      minutes.failureReason = (err as Error).message;
      await this.minutesRepo.save(minutes);
      this.logger.warn(
        `MoM job failed for ${meetingId}: ${(err as Error).message}`,
      );
      return minutes;
    }
  }

  private async loadChatLines(meetingId: string): Promise<string[]> {
    const live = await this.sessionService.getChatHistory(meetingId).catch(() => []);
    if (live.length) {
      return live.map((msg) => {
        const who = msg.guestDisplayName || msg.senderUserId || 'Participant';
        return `${who}: ${msg.body}`;
      });
    }
    const audit = await this.chatAuditRepo.find({
      where: { meetingId },
      order: { sentAt: 'ASC' },
      take: 200,
    });
    return audit.map((msg) => {
      const who = msg.guestDisplayName || msg.senderUserId || 'Participant';
      return `${who}: ${msg.body}`;
    });
  }

  private buildSummary(title: string, lines: string[]): string {
    if (!lines.length) {
      return `${title}: no transcript or chat was captured.`;
    }
    const excerpt = lines.slice(0, 12).join(' ');
    return excerpt.length > 1200 ? `${excerpt.slice(0, 1197)}...` : excerpt;
  }

  private extractMatches(lines: string[], patterns: RegExp[]): string[] {
    const hits: string[] = [];
    for (const line of lines) {
      if (patterns.some((pattern) => pattern.test(line))) {
        hits.push(line);
      }
      if (hits.length >= 20) break;
    }
    return hits;
  }
}

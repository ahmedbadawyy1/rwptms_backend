import { MeetingTranscriptsAndMinutes1765500000000 } from './migrations/1765500000000-MeetingTranscriptsAndMinutes';

describe('MeetingTranscriptsAndMinutes migration', () => {
  it('creates transcript and minutes tables with meeting FKs and indexes', async () => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    };
    await new MeetingTranscriptsAndMinutes1765500000000().up(
      queryRunner as never,
    );
    const sql = queries.join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "meeting_transcript_segments"');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "meeting_minutes"');
    expect(sql).toContain('REFERENCES "meetings"("id") ON DELETE CASCADE');
    expect(sql).toContain('idx_meeting_transcript_meeting_start');
    expect(sql).toContain('idx_meeting_transcript_org_meeting');
    expect(sql).toContain('idx_meeting_minutes_org');
  });
});

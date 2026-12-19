import { MeetingGuestDeviceHash1765800000000 } from './migrations/1765800000000-MeetingGuestDeviceHash';

describe('MeetingGuestDeviceHash migration', () => {
  it('adds guest_device_hash and a meeting/hash index', async () => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    };
    await new MeetingGuestDeviceHash1765800000000().up(queryRunner as never);
    const sql = queries.join('\n');
    expect(sql).toContain('"guest_device_hash" varchar(64)');
    expect(sql).toContain('idx_meeting_participants_guest_device');
  });
});

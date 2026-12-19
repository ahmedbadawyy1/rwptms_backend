import { RpcException } from '@nestjs/microservices';
import { MeetingBan, MeetingParticipant } from '../entities';
import {
  MeetingBanService,
  banKeysForParticipant,
} from './meeting-ban.service';

describe('MeetingBanService', () => {
  const meetingId = 'meet-1';
  const sets = new Map<string, Set<string>>();
  const redis = {
    exists: jest.fn(async (key: string) => sets.has(key)),
    sismember: jest.fn(async (key: string, member: string) =>
      Boolean(sets.get(key)?.has(member)),
    ),
    sadd: jest.fn(async (key: string, ...members: string[]) => {
      const set = sets.get(key) ?? new Set<string>();
      for (const member of members) set.add(member);
      sets.set(key, set);
    }),
    expire: jest.fn().mockResolvedValue(undefined),
    del: jest.fn(async (key: string) => {
      sets.delete(key);
    }),
  };
  const rows: MeetingBan[] = [];
  const banRepo = {
    findOne: jest.fn(async ({ where }: { where: Partial<MeetingBan> }) =>
      rows.find(
        (row) =>
          (!where.id || row.id === where.id) &&
          (!where.meetingId || row.meetingId === where.meetingId) &&
          (!where.participantId || row.participantId === where.participantId) &&
          (where.liftedAt === undefined || row.liftedAt == null),
      ) ?? null,
    ),
    find: jest.fn(async ({ where }: { where: Partial<MeetingBan> }) =>
      rows.filter(
        (row) =>
          row.meetingId === where.meetingId &&
          (where.liftedAt === undefined || row.liftedAt == null),
      ),
    ),
    save: jest.fn(async (row: MeetingBan) => {
      if (!row.id) row.id = `ban-${rows.length + 1}`;
      if (!row.createdAt) row.createdAt = new Date();
      const idx = rows.findIndex((existing) => existing.id === row.id);
      if (idx >= 0) rows[idx] = row;
      else rows.push(row);
      return row;
    }),
    create: jest.fn((row: Partial<MeetingBan>) => ({ ...row })),
  };

  const participant = {
    id: 'part-1',
    userId: 'user-1',
    taskioIdentityId: 'id-1',
    identityType: 'GUEST',
    email: 'Guest@Example.com',
    externalProvider: null,
    externalSubjectId: null,
    role: 'attendee',
  } as MeetingParticipant;

  let service: MeetingBanService;

  beforeEach(() => {
    jest.clearAllMocks();
    sets.clear();
    rows.length = 0;
    service = new MeetingBanService(redis as never, banRepo as never);
  });

  it('keys bans by user, identity, guest identity, and email', () => {
    expect(
      banKeysForParticipant(participant, ['guest-part-1']).sort(),
    ).toEqual(
      [
        'email:guest@example.com',
        'guest-part-1',
        'id-1',
        'part-1',
        'user-1',
      ].sort(),
    );
  });

  it('persists a ban and blocks rejoin until unbanned', async () => {
    await service.banParticipant({
      meetingId,
      organizationId: 'org-1',
      participant,
      identities: ['guest-part-1'],
      bannedByUserId: 'host-1',
    });

    await expect(service.assertNotBanned(meetingId, participant)).rejects.toBeInstanceOf(
      RpcException,
    );
    try {
      await service.assertNotBanned(meetingId, participant);
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'PARTICIPANT_BANNED' }),
      );
    }

    const listed = await service.listActive(meetingId);
    expect(listed).toHaveLength(1);

    await service.unban(meetingId, listed[0].id);
    await expect(service.assertNotBanned(meetingId, participant)).resolves.toBeUndefined();
  });

  it('keys anonymous guest bans by the signed device hash', () => {
    expect(
      banKeysForParticipant({
        ...participant,
        guestDeviceHash: 'abc123',
      }),
    ).toEqual(expect.arrayContaining(['guestdevice:abc123']));
  });

  it('blocks a returning guest by email even after a new participant row is created', async () => {
    await service.banParticipant({
      meetingId,
      organizationId: 'org-1',
      participant,
      identities: ['guest-part-1'],
    });
    const returning = {
      ...participant,
      id: 'part-2',
    } as MeetingParticipant;
    await expect(service.assertNotBanned(meetingId, returning)).rejects.toBeInstanceOf(
      RpcException,
    );
  });
});

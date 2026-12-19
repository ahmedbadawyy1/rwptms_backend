jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    generateLivekitToken: jest.fn().mockResolvedValue('lk-bo-token'),
    ensureLivekitRoom: jest.fn().mockResolvedValue(undefined),
    deleteLivekitRoom: jest.fn().mockResolvedValue(undefined),
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    listLivekitParticipants: jest.fn().mockResolvedValue([]),
  };
});

import { ConfigService } from '@nestjs/config';
import {
  deleteLivekitRoom,
  generateLivekitToken,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting, MeetingBreakoutAssignment, MeetingBreakoutSession, MeetingParticipant } from '../entities';
import {
  MeetingBreakoutService,
  breakoutLivekitRoom,
  parseBreakoutLivekitRoom,
} from './meeting-breakout.service';

const mintToken = generateLivekitToken as jest.MockedFunction<
  typeof generateLivekitToken
>;
const sendData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const deleteRoom = deleteLivekitRoom as jest.MockedFunction<
  typeof deleteLivekitRoom
>;

function repo<T extends { id?: string }>() {
  const rows: T[] = [];
  return {
    rows,
    create: jest.fn((data: T) => ({ ...data })),
    save: jest.fn(async (row: T | T[]) => {
      const list = Array.isArray(row) ? row : [row];
      const saved = list.map((item) => {
        const next = {
          ...item,
          id: item.id ?? `id-${rows.length + 1}-${Math.random().toString(16).slice(2)}`,
        } as T;
        const idx = rows.findIndex((r) => r.id && r.id === next.id);
        if (idx >= 0) rows[idx] = next;
        else rows.push(next);
        return next;
      });
      return Array.isArray(row) ? saved : saved[0];
    }),
    find: jest.fn(async (opts?: { where?: Record<string, unknown>; order?: Record<string, string>; take?: number }) => {
      let out = rows.filter((row) =>
        Object.entries(opts?.where ?? {}).every(([k, v]) => {
          if (v && typeof v === 'object' && '_type' in (v as object)) return true;
          return (row as Record<string, unknown>)[k] === v;
        }),
      );
      if (opts?.order) {
        const [key, dir] = Object.entries(opts.order)[0] ?? [];
        if (key) {
          out = [...out].sort((a, b) => {
            const av = String((a as Record<string, unknown>)[key] ?? '');
            const bv = String((b as Record<string, unknown>)[key] ?? '');
            return dir === 'DESC' ? bv.localeCompare(av) : av.localeCompare(bv);
          });
        }
      }
      if (opts?.take) out = out.slice(0, opts.take);
      return out;
    }),
    findOne: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      const found = rows.find((row) =>
        Object.entries(opts?.where ?? {}).every(
          ([k, v]) => (row as Record<string, unknown>)[k] === v,
        ),
      );
      return found ?? null;
    }),
    delete: jest.fn(async (where: Record<string, unknown>) => {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const row = rows[i] as Record<string, unknown>;
        if (Object.entries(where).every(([k, v]) => row[k] === v)) {
          rows.splice(i, 1);
        }
      }
    }),
    createQueryBuilder: jest.fn(() => {
      let patch: Record<string, unknown> = {};
      let id: string | undefined;
      let statuses: string[] = [];
      const builder = {
        update: () => builder,
        set: (value: Record<string, unknown>) => {
          patch = value;
          return builder;
        },
        where: (_sql: string, params: { id: string; statuses: string[] }) => {
          id = params.id;
          statuses = params.statuses;
          return builder;
        },
        execute: async () => {
          const row = rows.find((item) => item.id === id) as
            | (T & { status?: string })
            | undefined;
          if (!row || !statuses.includes(String(row.status))) {
            return { affected: 0 };
          }
          Object.assign(row, patch);
          return { affected: 1 };
        },
      };
      return builder;
    }),
  };
}

describe('breakout LiveKit room names', () => {
  it('builds and parses <mainRoom>-bo-<k>', () => {
    expect(breakoutLivekitRoom('rwptms-meeting-abc', 2)).toBe(
      'rwptms-meeting-abc-bo-2',
    );
    expect(parseBreakoutLivekitRoom('rwptms-meeting-abc-bo-2')).toEqual({
      parentRoom: 'rwptms-meeting-abc',
      roomIndex: 2,
    });
    expect(parseBreakoutLivekitRoom('rwptms-meeting-abc')).toBeNull();
  });
});

describe('MeetingBreakoutService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-org1-meet-1',
    status: 'live',
    hostSecretHash: null,
    settings: { maxParticipants: 20, screenSharePolicy: 'everyone' },
  } as Meeting;

  const host = {
    id: '11111111-1111-4111-8111-111111111111',
    meetingId: 'meet-1',
    userId: 'host-user',
    role: 'host',
    displayName: 'Host',
    identityType: 'WORKSPACE_USER',
    joinedAt: new Date(),
    leftAt: null,
  } as MeetingParticipant;

  const alice = {
    id: '22222222-2222-4222-8222-222222222222',
    meetingId: 'meet-1',
    userId: 'alice',
    role: 'attendee',
    displayName: 'Alice',
    identityType: 'WORKSPACE_USER',
    joinedAt: new Date(),
    leftAt: null,
  } as MeetingParticipant;

  const bob = {
    id: '33333333-3333-4333-8333-333333333333',
    meetingId: 'meet-1',
    userId: 'bob',
    role: 'attendee',
    displayName: 'Bob',
    identityType: 'WORKSPACE_USER',
    joinedAt: new Date(),
    leftAt: null,
  } as MeetingParticipant;

  let meetingRepo: ReturnType<typeof repo<Meeting>>;
  let participantRepo: ReturnType<typeof repo<MeetingParticipant>>;
  let sessionRepo: ReturnType<typeof repo<MeetingBreakoutSession>>;
  let assignmentRepo: ReturnType<typeof repo<MeetingBreakoutAssignment>>;
  let service: MeetingBreakoutService;

  const hostService = {
    userCanModerate: jest.fn(async (_m: Meeting, userId: string) => userId === 'host-user'),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(false),
    isActiveHostParticipant: jest.fn(
      async (_id: string, participantId: string) => participantId === host.id,
    ),
  };
  const sessionService = {
    listParticipants: jest.fn(),
    getDevicesForUser: jest.fn().mockResolvedValue([]),
    getDeviceByIdentity: jest.fn().mockResolvedValue(null),
    getModerationState: jest.fn().mockResolvedValue({
      allowParticipantsToUnmute: true,
      mutedByHost: [],
    }),
  };
  const redis = { get: jest.fn().mockResolvedValue(null) };

  beforeEach(() => {
    jest.clearAllMocks();
    mintToken.mockResolvedValue('lk-bo-token');
    meetingRepo = repo<Meeting>();
    participantRepo = repo<MeetingParticipant>();
    sessionRepo = repo<MeetingBreakoutSession>();
    assignmentRepo = repo<MeetingBreakoutAssignment>();
    meetingRepo.rows.push({ ...meeting });
    participantRepo.rows.push({ ...host }, { ...alice }, { ...bob });
    sessionService.listParticipants.mockResolvedValue([
      { participantId: host.id, identity: 'u:host-user', displayName: 'Host', joinedAt: '' },
      { participantId: alice.id, identity: 'u:alice', displayName: 'Alice', joinedAt: '' },
      { participantId: bob.id, identity: 'u:bob', displayName: 'Bob', joinedAt: '' },
    ]);
    service = new MeetingBreakoutService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      sessionRepo as never,
      assignmentRepo as never,
      hostService as never,
      sessionService as never,
      redis as never,
    );
  });

  async function createAndOpen() {
    await service.create({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      count: 2,
      assignmentMode: 'manual',
      assignments: [
        { participantId: alice.id, roomIndex: 1 },
        { participantId: bob.id, roomIndex: 2 },
      ],
    });
    return service.open({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
    });
  }

  it('opening breakouts does not hand every participant token to the moderator', async () => {
    const result = await createAndOpen();
    expect(result.tokens).toBeUndefined();
    expect(mintToken).not.toHaveBeenCalled();
  });

  it('closing breakouts returns everyone to the main room without ending the meeting', async () => {
    await createAndOpen();
    const closed = await service.close({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
    });
    expect(closed).toEqual(
      expect.objectContaining({
        meetingId: meeting.id,
        status: 'closed',
        meetingEnded: false,
      }),
    );
    expect(meetingRepo.rows[0].status).toBe('live');
    expect(deleteRoom).toHaveBeenCalledWith(
      expect.anything(),
      `${meeting.livekitRoom}-bo-1`,
    );
    expect(deleteRoom).not.toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
    );
    expect(sendData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({ type: 'meeting.breakout.closed' }),
      'meeting.breakout',
    );

    mintToken.mockClear();
    const returned = await service.returnToMain({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
    });
    expect(returned.livekitRoom).toBe(meeting.livekitRoom);
    expect(mintToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ roomName: meeting.livekitRoom }),
    );
    expect(assignmentRepo.rows).toHaveLength(0);
  });

  it('reports a host as absent from every room after a breakout disconnect', async () => {
    await createAndOpen();
    await expect(
      service.isIdentityStillPresent(meeting, `u:${host.userId}`),
    ).resolves.toBe(false);
  });

  it('suppresses main-room leave only for assigned participants while breakouts are open', async () => {
    await createAndOpen();
    await expect(
      service.shouldSuppressMainLeave(meeting.id, 'u:alice'),
    ).resolves.toBe(true);
    await expect(
      service.shouldSuppressMainLeave(meeting.id, 'u:host-user'),
    ).resolves.toBe(false);
  });

  it('broadcast reaches all breakout rooms', async () => {
    await createAndOpen();
    sendData.mockClear();
    const result = await service.broadcast({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      message: 'Wrap up in two minutes',
    });
    expect(result.rooms).toEqual([
      `${meeting.livekitRoom}-bo-1`,
      `${meeting.livekitRoom}-bo-2`,
    ]);
    expect(sendData).toHaveBeenCalledTimes(2);
    expect(sendData).toHaveBeenCalledWith(
      expect.anything(),
      `${meeting.livekitRoom}-bo-1`,
      expect.objectContaining({
        type: 'meeting.breakout.broadcast',
        message: 'Wrap up in two minutes',
      }),
      'meeting.breakout',
    );
    expect(sendData).toHaveBeenCalledWith(
      expect.anything(),
      `${meeting.livekitRoom}-bo-2`,
      expect.objectContaining({
        type: 'meeting.breakout.broadcast',
        message: 'Wrap up in two minutes',
      }),
      'meeting.breakout',
    );
  });

  it('persists assignments so a reconnecting participant can fetch their sub-room token', async () => {
    await createAndOpen();
    const state = await service.get({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
    });
    expect(state.assignment).toEqual(
      expect.objectContaining({
        participantId: alice.id,
        roomIndex: 1,
        livekitRoom: `${meeting.livekitRoom}-bo-1`,
      }),
    );
    expect((state.token as { livekitRoom: string }).livekitRoom).toBe(
      `${meeting.livekitRoom}-bo-1`,
    );
    expect(state.tokens).toBeUndefined();
  });

  it('move does not return another participant LiveKit token', async () => {
    await createAndOpen();
    mintToken.mockClear();
    const moved = await service.move({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
      participantId: alice.id,
      roomIndex: 2,
    });
    expect(moved.livekitToken).toBeUndefined();
    expect(moved.token).toBeUndefined();
    expect(moved).toEqual(
      expect.objectContaining({
        participantId: alice.id,
        roomIndex: 2,
      }),
    );
    expect(sendData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.breakout.assigned',
        legacyType: 'meeting.breakout.moved',
      }),
      'meeting.breakout',
    );
  });

  it('lets a participant return to the main room while breakouts are open', async () => {
    await createAndOpen();
    const returned = await service.returnToMain({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'alice',
    });
    expect(returned.livekitRoom).toBe(meeting.livekitRoom);
  });

  it('skips close broadcasts when another instance already closed the session', async () => {
    await createAndOpen();
    sessionRepo.createQueryBuilder.mockImplementationOnce(() => {
      const builder = {
        update: () => builder,
        set: () => builder,
        where: () => builder,
        execute: async () => ({ affected: 0 }),
      };
      return builder;
    });
    sendData.mockClear();
    await service.close({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'host-user',
    });
    expect(sendData).not.toHaveBeenCalled();
  });
});

jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
    mergeLivekitRoomMetadata: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { createHash } from 'crypto';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  mergeLivekitRoomMetadata,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingReactionsService } from './meeting-reactions.service';
import { primaryLivekitIdentity } from './meeting-session.service';

const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;
const mergeMetadata = mergeLivekitRoomMetadata as jest.MockedFunction<
  typeof mergeLivekitRoomMetadata
>;

describe('MeetingReactionsService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    hostUserId: 'user-host',
  } as Meeting;

  const participant = {
    id: 'part-1',
    meetingId: meeting.id,
    userId: 'user-1',
    displayName: 'Ada',
    role: 'attendee',
  } as MeetingParticipant;

  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = { findOne: jest.fn() };
  const hands: Record<string, number> = {};
  const sessionService = {
    isActiveParticipant: jest.fn().mockResolvedValue(true),
    listParticipants: jest.fn(),
    setHandRaised: jest.fn(async (_id: string, participantId: string, raised: boolean) => {
      if (raised) hands[participantId] = 1;
      else delete hands[participantId];
      return { ...hands };
    }),
    clearHands: jest.fn(async () => {
      for (const key of Object.keys(hands)) delete hands[key];
      return {};
    }),
    get: jest.fn(async () => ({ handsRaised: { ...hands } })),
  };
  const hostService = {
    userCanModerate: jest.fn().mockResolvedValue(false),
    taskioIdentityCanModerate: jest.fn().mockResolvedValue(false),
  };
  const redisStore = new Map<string, string>();
  const redis = {
    get: jest.fn(async (key: string) => redisStore.get(key) ?? null),
    incr: jest.fn(async (key: string) => {
      const next = Number(redisStore.get(key) ?? '0') + 1;
      redisStore.set(key, String(next));
      return next;
    }),
    expire: jest.fn().mockResolvedValue(undefined),
    eval: jest.fn(async (_script: string, keys: string[]) => {
      const key = keys[0];
      const next = Number(redisStore.get(key) ?? '0') + 1;
      redisStore.set(key, String(next));
      return next;
    }),
  };

  let service: MeetingReactionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    redisStore.clear();
    for (const key of Object.keys(hands)) delete hands[key];
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockResolvedValue({ ...participant });
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: participant.id,
        userId: participant.userId,
        identity: primaryLivekitIdentity('user-1'),
        displayName: 'Ada',
      },
    ]);
    service = new MeetingReactionsService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      sessionService as never,
      hostService as never,
      redis as never,
    );
  });

  it('keys raised hands by the authenticated participant and hydrates later readers', async () => {
    const result = await service.setHand(
      {
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        participantId: 'someone-else',
      },
      true,
    );

    expect(sessionService.setHandRaised).toHaveBeenCalledWith(
      meeting.id,
      participant.id,
      true,
    );
    expect(result.handsRaised).toEqual({ [participant.id]: 1 });
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.HAND_CHANGED,
        participantId: participant.id,
        raised: true,
      }),
      'meeting.reactions',
    );
    expect(mergeMetadata).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      { handsRaised: { [participant.id]: 1 } },
    );
    await expect(sessionService.get(meeting.id)).resolves.toEqual({
      handsRaised: { [participant.id]: 1 },
    });
  });

  it('derives the reaction sender from auth, not payload identity fields', async () => {
    const result = await service.sendReaction(
      {
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        participantId: 'spoofed',
      },
      '👏',
    );

    expect(result).toEqual(
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.REACTION,
        participantId: participant.id,
        identity: primaryLivekitIdentity('user-1'),
        emoji: '👏',
      }),
    );
  });

  it('rejects emojis outside the allow-list and rate-limits bursts', async () => {
    await expect(
      service.sendReaction(
        {
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'user-1',
        },
        '💣',
      ),
    ).rejects.toBeInstanceOf(RpcException);

    for (let i = 0; i < 5; i += 1) {
      await service.sendReaction(
        {
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'user-1',
        },
        '👍',
      );
    }
    await expect(
      service.sendReaction(
        {
          meetingId: meeting.id,
          orgId: meeting.organizationId,
          userId: 'user-1',
        },
        '👍',
      ),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('accepts a guest only with a matching session secret', async () => {
    const secret = 'guest-session-secret-value';
    redisStore.set(
      `meeting:refresh-secret:${meeting.id}:${participant.id}`,
      createHash('sha256').update(secret).digest('hex'),
    );
    participantRepo.findOne.mockResolvedValue({
      ...participant,
      userId: null,
    });

    await expect(
      service.setHand(
        {
          meetingId: meeting.id,
          participantId: participant.id,
          sessionSecret: 'wrong-secret-value!!',
        },
        true,
      ),
    ).rejects.toBeInstanceOf(RpcException);

    await expect(
      service.setHand(
        {
          meetingId: meeting.id,
          participantId: participant.id,
          sessionSecret: secret,
        },
        true,
      ),
    ).resolves.toEqual(
      expect.objectContaining({ participantId: participant.id, raised: true }),
    );
  });
});

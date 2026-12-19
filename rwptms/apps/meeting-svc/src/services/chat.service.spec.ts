jest.mock('@rwptms/shared', () => {
  const actual = jest.requireActual('@rwptms/shared') as Record<string, unknown>;
  return {
    ...actual,
    sendLivekitRoomData: jest.fn().mockResolvedValue(undefined),
  };
});

import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import {
  MEETING_CHAT_TOPIC,
  MEETING_CONTROL_TYPES,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting } from '../entities';
import { ChatService } from './chat.service';
import { primaryLivekitIdentity } from './meeting-session.service';

const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;

describe('ChatService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
  } as Meeting;

  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = { findOne: jest.fn() };
  const auditRepo = {
    save: jest.fn(async (row) => row),
    create: jest.fn((row) => row),
    findOne: jest.fn(),
  };
  const sessionService = {
    isActiveParticipant: jest.fn().mockResolvedValue(true),
    appendChat: jest.fn().mockResolvedValue(undefined),
    listParticipants: jest.fn(),
    getChatHistory: jest.fn(),
  };

  let service: ChatService;

  beforeEach(() => {
    jest.clearAllMocks();
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    participantRepo.findOne.mockResolvedValue({
      id: 'part-1',
      meetingId: meeting.id,
      userId: 'user-1',
      displayName: 'Ada',
    });
    sessionService.getChatHistory.mockResolvedValue([{ id: 'prev-1' }]);
    auditRepo.findOne.mockResolvedValue(null);
    sessionService.listParticipants.mockResolvedValue([
      {
        participantId: 'part-1',
        userId: 'user-1',
        identity: primaryLivekitIdentity('user-1'),
        displayName: 'Ada',
      },
    ]);
    service = new ChatService(
      { get: () => undefined } as unknown as ConfigService,
      meetingRepo as never,
      participantRepo as never,
      auditRepo as never,
      sessionService as never,
    );
  });

  it('persists the message and broadcasts a RELIABLE meeting.chat.message packet', async () => {
    const stored = await service.send({
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      userId: 'user-1',
      body: 'Hello everyone',
      replyTo: 'prev-1',
    });

    expect(sessionService.appendChat).toHaveBeenCalledWith(
      meeting.id,
      meeting.organizationId,
      expect.objectContaining({
        id: stored.id,
        body: 'Hello everyone',
        replyTo: 'prev-1',
      }),
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: MEETING_CONTROL_TYPES.CHAT_MESSAGE,
        id: stored.id,
        senderIdentity: primaryLivekitIdentity('user-1'),
        senderName: 'Ada',
        body: 'Hello everyone',
        createdAt: stored.sentAt,
        replyTo: 'prev-1',
        message: expect.objectContaining({
          id: stored.id,
          senderParticipantId: 'part-1',
          senderIdentity: primaryLivekitIdentity('user-1'),
          senderName: 'Ada',
          body: 'Hello everyone',
          createdAt: stored.sentAt,
          replyTo: 'prev-1',
        }),
      }),
      MEETING_CHAT_TOPIC,
    );
  });

  it('rejects replyTo that is not a message in this meeting', async () => {
    sessionService.getChatHistory.mockResolvedValue([]);
    auditRepo.findOne.mockResolvedValue(null);
    await expect(
      service.send({
        meetingId: meeting.id,
        orgId: meeting.organizationId,
        userId: 'user-1',
        body: 'Hello everyone',
        replyTo: 'missing-msg',
      }),
    ).rejects.toBeInstanceOf(RpcException);
    expect(sessionService.appendChat).not.toHaveBeenCalled();
  });

  it('returns the same history payload from GET chat', async () => {
    sessionService.getChatHistory.mockResolvedValue([
      { id: 'm1', body: 'Hello', sentAt: '2026-01-01T00:00:00.000Z' },
    ]);
    await expect(
      service.history({ meetingId: meeting.id, orgId: meeting.organizationId }),
    ).resolves.toEqual([
      { id: 'm1', body: 'Hello', sentAt: '2026-01-01T00:00:00.000Z' },
    ]);
  });
});

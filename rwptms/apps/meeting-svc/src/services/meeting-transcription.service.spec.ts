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
  MEETING_CAPTIONS_TOPIC,
  sendLivekitRoomData,
} from '@rwptms/shared';
import { Meeting } from '../entities';
import { MeetingTranscriptionService } from './meeting-transcription.service';

const sendRoomData = sendLivekitRoomData as jest.MockedFunction<
  typeof sendLivekitRoomData
>;

describe('MeetingTranscriptionService', () => {
  const meeting = {
    id: 'meet-1',
    organizationId: 'org-1',
    livekitRoom: 'rwptms-meeting-meet-1',
    status: 'live',
    title: 'Standup',
    hostUserId: 'host-1',
    hostSecretHash: null,
    settings: {},
  } as Meeting;

  const meetingRepo = { findOne: jest.fn() };
  const participantRepo = { findOne: jest.fn() };
  const segmentRepo = {
    find: jest.fn(),
    save: jest.fn(),
    create: jest.fn((row) => row),
    count: jest.fn(),
  };
  const minutesRepo = { findOne: jest.fn() };
  const hostService = {
    userCanModerate: jest.fn(),
    taskioIdentityCanModerate: jest.fn(),
  };
  const redis = {
    set: jest.fn(),
    get: jest.fn(),
    del: jest.fn(),
    exists: jest.fn(),
  };
  const momJob = { enqueue: jest.fn(), regenerate: jest.fn() };
  const pollsService = { hasEngagement: jest.fn().mockResolvedValue(false) };
  const configValues: Record<string, string | undefined> = {};
  const config = {
    get: (key: string) => configValues[key],
  } as unknown as ConfigService;

  let service: MeetingTranscriptionService;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(configValues).forEach((key) => delete configValues[key]);
    configValues.MEET_TRANSCRIPTION_SERVICE_KEY = 'svc-secret';
    meetingRepo.findOne.mockResolvedValue({ ...meeting });
    hostService.userCanModerate.mockResolvedValue(true);
    segmentRepo.save.mockImplementation(async (row) => ({
      id: 'seg-1',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      ...row,
    }));
    segmentRepo.count.mockResolvedValue(0);
    redis.get.mockResolvedValue(null);
    redis.exists.mockResolvedValue(false);
    momJob.enqueue.mockResolvedValue({ id: 'min-1', status: 'pending' });
    service = new MeetingTranscriptionService(
      config,
      meetingRepo as never,
      participantRepo as never,
      segmentRepo as never,
      minutesRepo as never,
      hostService as never,
      redis as never,
      momJob as never,
      pollsService as never,
    );
  });

  async function rpcCode(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      throw new Error('expected RpcException');
    } catch (err) {
      expect(err).toBeInstanceOf(RpcException);
      return ((err as RpcException).getError() as { code: string }).code;
    }
  }

  it('returns TRANSCRIPTION_UNAVAILABLE when no STT provider is configured', async () => {
    expect(await rpcCode(service.start({ meetingId: meeting.id, userId: 'host-1', orgId: 'org-1' }))).toBe(
      'TRANSCRIPTION_UNAVAILABLE',
    );
    expect(segmentRepo.save).not.toHaveBeenCalled();
  });

  it('records external STT intent when a non-LiveKit provider is configured', async () => {
    configValues.MEET_STT_PROVIDER = 'external';
    const result = await service.start({
      meetingId: meeting.id,
      userId: 'host-1',
      orgId: 'org-1',
    });
    expect(result).toEqual(
      expect.objectContaining({ status: 'active', provider: 'external' }),
    );
    expect(redis.set).toHaveBeenCalledWith(
      'meeting:transcription:intent:meet-1',
      expect.stringContaining('"provider":"external"'),
      expect.any(Number),
    );
  });

  it('rejects worker ingest without the service key', async () => {
    expect(
      await rpcCode(
        service.ingestSegment(meeting.id, undefined, {
          text: 'hello',
          isFinal: true,
        }),
      ),
    ).toBe('UNAUTHORIZED');
    expect(segmentRepo.save).not.toHaveBeenCalled();
  });

  it('persists final segments and broadcasts captions', async () => {
    const result = await service.ingestSegment(meeting.id, 'svc-secret', {
      speakerIdentity: 'u:host-1',
      speakerName: 'Ada',
      startMs: 100,
      endMs: 800,
      language: 'en',
      text: 'Hello team',
      isFinal: true,
    });
    expect(result.persisted).toBe(true);
    expect(segmentRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId: meeting.id,
        speakerIdentity: 'u:host-1',
        speakerName: 'Ada',
        startMs: 100,
        endMs: 800,
        language: 'en',
        text: 'Hello team',
      }),
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.caption',
        text: 'Hello team',
        isFinal: true,
        final: true,
        segmentId: 'seg-1',
      }),
      MEETING_CAPTIONS_TOPIC,
    );
  });

  it('broadcasts interim segments without persisting them', async () => {
    const result = await service.ingestSegment(meeting.id, 'svc-secret', {
      speakerIdentity: 'u:host-1',
      text: 'Hel',
      isFinal: false,
    });
    expect(result.persisted).toBe(false);
    expect(segmentRepo.save).not.toHaveBeenCalled();
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.caption',
        text: 'Hel',
        isFinal: false,
      }),
      MEETING_CAPTIONS_TOPIC,
    );
  });

  it('enqueues a MoM job when a transcribed meeting ends', async () => {
    redis.exists.mockResolvedValue(true);
    await service.onMeetingEnded(meeting);
    expect(momJob.enqueue).toHaveBeenCalledWith(meeting);
  });

  it('reports transcription failed when the LiveKit agent does not dispatch', async () => {
    configValues.MEET_STT_PROVIDER = 'livekit';
    expect(
      await rpcCode(
        service.start({ meetingId: meeting.id, userId: 'host-1', orgId: 'org-1' }),
      ),
    ).toBe('TRANSCRIPTION_UNAVAILABLE');
    expect(redis.set).toHaveBeenCalledWith(
      'meeting:transcription:meet-1',
      expect.stringContaining('"status":"failed"'),
      expect.any(Number),
    );
    expect(sendRoomData).toHaveBeenCalledWith(
      expect.anything(),
      meeting.livekitRoom,
      expect.objectContaining({
        type: 'meeting.transcription.state',
        status: 'failed',
        enabled: false,
      }),
      MEETING_CAPTIONS_TOPIC,
    );
  });

  it('regenerates minutes for a moderator', async () => {
    momJob.regenerate = jest.fn().mockResolvedValue({
      id: 'min-1',
      meetingId: meeting.id,
      status: 'pending',
      summary: null,
      decisions: [],
      actionItems: [],
      polls: [],
      questions: [],
      failureReason: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const result = await service.regenerateMinutes({
      meetingId: meeting.id,
      userId: 'host-1',
      orgId: 'org-1',
    });
    expect(momJob.regenerate).toHaveBeenCalled();
    expect(result.status).toBe('pending');
  });
});

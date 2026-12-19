import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { AccessToken } from 'livekit-server-sdk';
import { MeetingHttpController } from './meeting-http.controller';

const API_KEY = 'testkey';
const API_SECRET = 'testsecret_change_me_32chars!!';

function bodyHash(raw: string): string {
  return createHash('sha256').update(raw).digest('base64');
}

async function signWebhook(raw: string): Promise<string> {
  const token = new AccessToken(API_KEY, API_SECRET);
  token.sha256 = bodyHash(raw);
  return token.toJwt();
}

function makeReq(
  raw: string | undefined,
  ip = '203.0.113.9',
): Request & { rawBody?: Buffer } {
  return {
    rawBody: raw != null ? Buffer.from(raw, 'utf8') : undefined,
    ip,
    socket: { remoteAddress: ip },
    body: { event: 'forged_should_never_be_used' },
  } as unknown as Request & { rawBody?: Buffer };
}

describe('MeetingHttpController LiveKit webhook auth', () => {
  const meetingRepo = { findOne: jest.fn() };
  const meetingService = {
    onLivekitIdentityLeft: jest.fn(),
    endAsSystem: jest.fn(),
    handleRoomFinished: jest.fn(),
    reconcileStaleDevices: jest.fn(),
  };
  const sessionService = { activePeopleCount: jest.fn() };
  const meetingRecordingService = { applyWebhookUpdate: jest.fn() };
  const screenShareService = {
    onTrackPublished: jest.fn(),
    onTrackUnpublished: jest.fn(),
    onPresenterLeft: jest.fn(),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'LIVEKIT_API_KEY') return API_KEY;
      if (key === 'LIVEKIT_API_SECRET') return API_SECRET;
      return undefined;
    }),
  };

  let controller: MeetingHttpController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new MeetingHttpController(
      config as unknown as ConfigService,
      meetingService as never,
      sessionService as never,
      meetingRecordingService as never,
      meetingRepo as never,
      {} as never,
      screenShareService as never,
      { handleIntent: jest.fn() } as never,
    );
  });

  it('rejects a missing Authorization header with 401 and no meeting state change', async () => {
    const raw = JSON.stringify({
      event: 'room_finished',
      room: { name: 'rwptms-meeting-abc' },
    });

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(meetingRepo.findOne).not.toHaveBeenCalled();
    expect(meetingService.endAsSystem).not.toHaveBeenCalled();
    expect(meetingService.onLivekitIdentityLeft).not.toHaveBeenCalled();
  });

  it('rejects an invalid Authorization header with 401 and no meeting state change', async () => {
    const raw = JSON.stringify({
      event: 'participant_left',
      room: { name: 'rwptms-meeting-abc' },
      participant: { identity: 'user-1' },
    });

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), 'not-a-valid-token'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(meetingRepo.findOne).not.toHaveBeenCalled();
    expect(meetingService.onLivekitIdentityLeft).not.toHaveBeenCalled();
  });

  it('rejects a body that was modified after signing with 401', async () => {
    const original = JSON.stringify({
      event: 'room_finished',
      room: { name: 'rwptms-meeting-abc' },
    });
    const auth = await signWebhook(original);
    const tampered = JSON.stringify({
      event: 'room_finished',
      room: { name: 'rwptms-meeting-evil' },
    });

    await expect(
      controller.handleLivekitWebhook(makeReq(tampered), auth),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(meetingRepo.findOne).not.toHaveBeenCalled();
    expect(meetingService.endAsSystem).not.toHaveBeenCalled();
  });

  it('rejects a missing raw body instead of falling back to req.body', async () => {
    const auth = await signWebhook('{}');

    await expect(
      controller.handleLivekitWebhook(makeReq(undefined), auth),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(meetingRepo.findOne).not.toHaveBeenCalled();
  });

  it('processes a correctly signed webhook as before', async () => {
    const raw = JSON.stringify({
      event: 'participant_left',
      room: { name: 'rwptms-meeting-abc' },
      participant: { identity: 'user-1' },
    });
    const auth = await signWebhook(raw);
    meetingRepo.findOne.mockResolvedValue({
      id: 'meet-1',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    });
    meetingService.onLivekitIdentityLeft.mockResolvedValue({
      personLeft: false,
    });
    (meetingService as { onLivekitParticipantJoined?: jest.Mock }).onLivekitParticipantJoined =
      jest.fn();

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(meetingRepo.findOne).toHaveBeenCalledWith({
      where: { livekitRoom: 'rwptms-meeting-abc' },
    });
    expect(meetingService.onLivekitIdentityLeft).toHaveBeenCalledWith(
      'meet-1',
      'user-1',
      undefined,
    );
    expect(screenShareService.onPresenterLeft).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'meet-1' }),
      'user-1',
    );
  });

  it('routes room_finished through handleRoomFinished instead of ending immediately', async () => {
    const raw = JSON.stringify({
      event: 'room_finished',
      room: { name: 'rwptms-meeting-abc' },
    });
    const auth = await signWebhook(raw);
    meetingRepo.findOne.mockResolvedValue({
      id: 'meet-1',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    });
    meetingService.handleRoomFinished.mockResolvedValue('ignored');

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(meetingService.handleRoomFinished).toHaveBeenCalled();
    expect(meetingService.endAsSystem).not.toHaveBeenCalled();
  });

  it('maps breakout room webhooks to the parent meeting and skips host-left/end', async () => {
    const raw = JSON.stringify({
      event: 'participant_left',
      room: { name: 'rwptms-meeting-abc-bo-1' },
      participant: { identity: 'user-1' },
    });
    const auth = await signWebhook(raw);
    meetingRepo.findOne.mockResolvedValue({
      id: 'meet-1',
      livekitRoom: 'rwptms-meeting-abc',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    });

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(meetingRepo.findOne).toHaveBeenCalledWith({
      where: { livekitRoom: 'rwptms-meeting-abc' },
    });
    expect(meetingService.onLivekitIdentityLeft).not.toHaveBeenCalled();
    expect(meetingService.handleRoomFinished).not.toHaveBeenCalled();
    expect(meetingService.endAsSystem).not.toHaveBeenCalled();
  });

  it('processes a breakout leave when the identity is gone from every room', async () => {
    const raw = JSON.stringify({
      event: 'participant_left',
      room: { name: 'rwptms-meeting-abc-bo-1' },
      participant: { identity: 'host-abc', sid: 'PA_HOST' },
    });
    const auth = await signWebhook(raw);
    const meeting = {
      id: 'meet-1',
      livekitRoom: 'rwptms-meeting-abc',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    };
    meetingRepo.findOne.mockResolvedValue(meeting);
    meetingService.onLivekitIdentityLeft.mockResolvedValue({
      personLeft: true,
    });
    sessionService.activePeopleCount.mockResolvedValue(1);
    const breakoutService = {
      isIdentityStillPresent: jest.fn().mockResolvedValue(false),
    };
    controller = new MeetingHttpController(
      config as unknown as ConfigService,
      meetingService as never,
      sessionService as never,
      meetingRecordingService as never,
      meetingRepo as never,
      {} as never,
      screenShareService as never,
      { handleIntent: jest.fn() } as never,
      undefined,
      breakoutService as never,
    );

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(breakoutService.isIdentityStillPresent).toHaveBeenCalledWith(
      meeting,
      'host-abc',
    );
    expect(meetingService.onLivekitIdentityLeft).toHaveBeenCalledWith(
      'meet-1',
      'host-abc',
      'PA_HOST',
      { force: true },
    );
  });

  it('ignores a breakout leave while the identity is still in another room', async () => {
    const raw = JSON.stringify({
      event: 'participant_connection_aborted',
      room: { name: 'rwptms-meeting-abc-bo-1' },
      participant: { identity: 'u:host' },
    });
    const auth = await signWebhook(raw);
    meetingRepo.findOne.mockResolvedValue({
      id: 'meet-1',
      livekitRoom: 'rwptms-meeting-abc',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    });
    const breakoutService = {
      isIdentityStillPresent: jest.fn().mockResolvedValue(true),
    };
    controller = new MeetingHttpController(
      config as unknown as ConfigService,
      meetingService as never,
      sessionService as never,
      meetingRecordingService as never,
      meetingRepo as never,
      {} as never,
      screenShareService as never,
      { handleIntent: jest.fn() } as never,
      undefined,
      breakoutService as never,
    );

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(meetingService.onLivekitIdentityLeft).not.toHaveBeenCalled();
  });

  it('maps breakout room_finished to the parent meeting without ending it', async () => {
    const raw = JSON.stringify({
      event: 'room_finished',
      room: { name: 'rwptms-meeting-abc-bo-2' },
    });
    const auth = await signWebhook(raw);
    meetingRepo.findOne.mockResolvedValue({
      id: 'meet-1',
      livekitRoom: 'rwptms-meeting-abc',
      status: 'live',
      endsAt: new Date(Date.now() + 60_000),
    });

    await expect(
      controller.handleLivekitWebhook(makeReq(raw), auth),
    ).resolves.toEqual({ ok: true });

    expect(meetingRepo.findOne).toHaveBeenCalledWith({
      where: { livekitRoom: 'rwptms-meeting-abc' },
    });
    expect(meetingService.handleRoomFinished).not.toHaveBeenCalled();
    expect(meetingService.endAsSystem).not.toHaveBeenCalled();
  });
});

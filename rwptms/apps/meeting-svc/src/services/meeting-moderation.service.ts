import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  listLivekitParticipants,
  muteLivekitPublishedTrack,
  pickLivekitConfigFromEnv,
  removeLivekitParticipant,
  sendLivekitRoomData,
  updateLivekitParticipantPermissions,
  type LivekitConfig,
} from '@rwptms/shared';
import {
  Meeting,
  MeetingModerationEvent,
  MeetingParticipant,
} from '../entities';
import { MeetingSessionService } from './meeting-session.service';

@Injectable()
export class MeetingModerationService {
  private readonly logger = new Logger(MeetingModerationService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingModerationEvent)
    private readonly moderationRepo: Repository<MeetingModerationEvent>,
    private readonly sessionService: MeetingSessionService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  private async getMeetingOrThrow(
    meetingId: string,
    orgId: string,
  ): Promise<Meeting> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: meetingId, organizationId: orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
  }

  private assertHost(meeting: Meeting, userId: string) {
    if (meeting.hostUserId !== userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
  }

  private async recordAudit(
    meetingId: string,
    actorUserId: string,
    action: MeetingModerationEvent['action'],
    targetParticipantId?: string | null,
    metadata?: Record<string, unknown>,
  ) {
    await this.moderationRepo.save(
      this.moderationRepo.create({
        meetingId,
        actorUserId,
        targetParticipantId: targetParticipantId ?? null,
        action,
        metadata: metadata ?? {},
        occurredAt: new Date(),
      }),
    );
  }

  private async applyMuteToIdentity(roomName: string, identity: string) {
    try {
      const participants = await listLivekitParticipants(this.livekit, roomName);
      const participant = participants.find((p) => p.identity === identity);
      const tracks =
        ((participant?.tracks as Array<Record<string, unknown>> | undefined) ?? [])
          .filter((track) => String(track.source ?? '').toLowerCase() === 'microphone');
      for (const track of tracks) {
        const sid = String(track.sid ?? '');
        if (sid) {
          await muteLivekitPublishedTrack(
            this.livekit,
            roomName,
            identity,
            sid,
            true,
          );
        }
      }
    } catch (err) {
      this.logger.warn(`Mute failed for ${identity}: ${(err as Error).message}`);
    }
  }

  private async updateIdentityPolicy(
    roomName: string,
    identity: string,
    allowMic: boolean,
  ) {
    try {
      await updateLivekitParticipantPermissions(
        this.livekit,
        roomName,
        identity,
        allowMic,
      );
    } catch (err) {
      this.logger.warn(
        `Permission update failed for ${identity}: ${(err as Error).message}`,
      );
    }
  }

  async getState(meetingId: string, orgId: string, userId?: string | null) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    if (userId && meeting.hostUserId !== userId) {
      const participant = await this.participantRepo.findOne({
        where: { meetingId, userId },
      });
      if (!participant) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Must be a meeting participant',
        });
      }
    }
    return this.sessionService.getModerationState(meetingId);
  }

  async muteAll(
    meetingId: string,
    orgId: string,
    userId: string,
    allowParticipantsToUnmute = true,
  ) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const allowUnmute = allowParticipantsToUnmute !== false;
    const participants = await this.sessionService.listParticipants(meetingId);
    const mutedByHost = participants
      .filter((p) => p.userId !== userId)
      .map((p) => p.participantId);

    for (const participant of participants) {
      if (participant.userId === userId) continue;
      await this.applyMuteToIdentity(meeting.livekitRoom, participant.identity);
      await this.updateIdentityPolicy(
        meeting.livekitRoom,
        participant.identity,
        allowUnmute,
      );
    }

    const state = await this.sessionService.setModerationState(
      meetingId,
      orgId,
      {
        muteAllActive: true,
        allowParticipantsToUnmute: allowUnmute,
        mutedByHost,
      },
    );
    await this.recordAudit(meetingId, userId, 'mute_all', null, {
      allowParticipantsToUnmute: allowUnmute,
      mutedParticipantIds: mutedByHost,
    });
    await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
      type: 'meeting.mute_all',
      moderation: state,
    });
    return state;
  }

  async allowUnmute(
    meetingId: string,
    orgId: string,
    userId: string,
    allowed: boolean,
  ) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const participants = await this.sessionService.listParticipants(meetingId);
    for (const participant of participants) {
      if (participant.userId === userId) continue;
      await this.updateIdentityPolicy(meeting.livekitRoom, participant.identity, allowed);
    }
    const state = await this.sessionService.setModerationState(
      meetingId,
      orgId,
      { allowParticipantsToUnmute: allowed },
    );
    await this.recordAudit(meetingId, userId, 'allow_unmute_changed', null, {
      allowed,
    });
    await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
      type: 'meeting.unmute_policy_changed',
      moderation: state,
    });
    return state;
  }

  async muteParticipant(
    meetingId: string,
    orgId: string,
    userId: string,
    targetParticipantId: string,
    lockUnmute = true,
  ) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const sessionParticipants = await this.sessionService.listParticipants(meetingId);
    const target = sessionParticipants.find((p) => p.participantId === targetParticipantId);
    if (!target) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found in live session',
      });
    }
    if (target.userId === userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Host cannot mute themselves with this endpoint',
      });
    }
    await this.applyMuteToIdentity(meeting.livekitRoom, target.identity);
    if (lockUnmute) {
      await this.updateIdentityPolicy(meeting.livekitRoom, target.identity, false);
    }
    const current = await this.sessionService.getModerationState(meetingId);
    const nextMuted = Array.from(new Set([...current.mutedByHost, targetParticipantId]));
    const state = await this.sessionService.setModerationState(meetingId, orgId, {
      mutedByHost: nextMuted,
      muteAllActive: current.muteAllActive || nextMuted.length > 0,
    });
    await this.recordAudit(meetingId, userId, 'mute_participant', targetParticipantId, {
      lockUnmute,
    });
    await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
      type: 'meeting.participant_muted',
      participantId: targetParticipantId,
      moderation: state,
    });
    return state;
  }

  async unmuteParticipant(
    meetingId: string,
    orgId: string,
    userId: string,
    targetParticipantId: string,
  ) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const sessionParticipants = await this.sessionService.listParticipants(meetingId);
    const target = sessionParticipants.find((p) => p.participantId === targetParticipantId);
    if (!target) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found in live session',
      });
    }
    await this.updateIdentityPolicy(meeting.livekitRoom, target.identity, true);
    const current = await this.sessionService.getModerationState(meetingId);
    const nextMuted = current.mutedByHost.filter((id) => id !== targetParticipantId);
    const state = await this.sessionService.setModerationState(meetingId, orgId, {
      mutedByHost: nextMuted,
      muteAllActive: current.muteAllActive,
    });
    await this.recordAudit(meetingId, userId, 'request_unmute', targetParticipantId, {});
    await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
      type: 'meeting.unmute_requested',
      participantId: targetParticipantId,
      moderation: state,
    }, 'meeting.control', [target.identity]);
    return state;
  }

  async kickParticipant(
    meetingId: string,
    orgId: string,
    userId: string,
    targetParticipantId: string,
  ) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const participant = await this.participantRepo.findOne({
      where: { id: targetParticipantId, meetingId },
    });
    if (!participant) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found',
      });
    }
    if (participant.role === 'host') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot remove the host',
      });
    }

    const sessionParticipants = await this.sessionService.listParticipants(meetingId);
    const live = sessionParticipants.find(
      (p) => p.participantId === targetParticipantId,
    );
    if (live?.identity) {
      await removeLivekitParticipant(
        this.livekit,
        meeting.livekitRoom,
        live.identity,
      );
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: 'meeting.participant_kicked',
          participantId: targetParticipantId,
        },
        'meeting.control',
        [live.identity],
      );
    }

    if (participant.userId) {
      await this.sessionService.removeDevicesForUser(meetingId, participant.userId);
    }
    await this.sessionService.removeParticipant(meetingId, targetParticipantId);
    participant.leftAt = new Date();
    await this.participantRepo.save(participant);
    await this.recordAudit(meetingId, userId, 'kick_participant', targetParticipantId, {});
    return { success: true };
  }
}

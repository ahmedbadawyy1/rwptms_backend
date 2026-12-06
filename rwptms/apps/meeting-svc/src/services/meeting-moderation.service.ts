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
import { verifyHostSecret } from '../utils/host-secret.util';

type HostAccessOpts = {
  orgId?: string;
  userId?: string;
  hostSecret?: string;
  taskioIdentityId?: string;
};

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

  private async getMeetingForHostAccess(
    meetingId: string,
    opts: HostAccessOpts,
  ): Promise<Meeting> {
    if (opts.hostSecret || opts.taskioIdentityId) {
      const meeting = await this.meetingRepo.findOne({
        where: { id: meetingId },
        relations: ['participants'],
      });
      if (!meeting) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Meeting not found',
        });
      }
      if (opts.hostSecret) {
        if (!verifyHostSecret(opts.hostSecret, meeting.hostSecretHash)) {
          throw new RpcException({
            code: 'FORBIDDEN',
            message: 'Invalid host secret',
          });
        }
        return meeting;
      }
      if (meeting.organizerIdentityId === opts.taskioIdentityId) {
        return meeting;
      }
      const hostParticipant = (meeting.participants ?? []).some(
        (p) =>
          p.role === 'host' && p.taskioIdentityId === opts.taskioIdentityId,
      );
      if (hostParticipant) return meeting;
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    if (!opts.orgId || !opts.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    const meeting = await this.getMeetingOrThrow(meetingId, opts.orgId);
    this.assertHost(meeting, opts.userId);
    return meeting;
  }

  private async resolveHostSkipIds(meetingId: string, userId?: string) {
    const skip = new Set<string>();
    if (userId) skip.add(userId);
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (meeting?.hostUserId) skip.add(meeting.hostUserId);
    const hostRows = await this.participantRepo.find({
      where: { meetingId, role: 'host' },
    });
    for (const row of hostRows) {
      skip.add(row.id);
      if (row.userId) skip.add(row.userId);
      if (row.taskioIdentityId) skip.add(row.taskioIdentityId);
    }
    // Also skip live session identities tied to host participant rows.
    const live = await this.sessionService.listParticipants(meetingId);
    for (const p of live) {
      if (
        skip.has(p.participantId) ||
        (p.userId && skip.has(p.userId))
      ) {
        skip.add(p.identity);
        skip.add(p.participantId);
      }
    }
    return skip;
  }

  private shouldSkipHostMute(
    skip: Set<string>,
    participant: { participantId: string; userId?: string | null; identity: string },
  ) {
    return (
      skip.has(participant.participantId) ||
      skip.has(participant.identity) ||
      Boolean(participant.userId && skip.has(participant.userId))
    );
  }

  private async resolveTargetParticipant(
    meetingId: string,
    opts: { participantId?: string; identity?: string },
  ) {
    const sessionParticipants =
      await this.sessionService.listParticipants(meetingId);
    const target = sessionParticipants.find((p) => {
      if (opts.participantId && p.participantId === opts.participantId) {
        return true;
      }
      if (opts.identity && p.identity === opts.identity) return true;
      return false;
    });
    if (!target) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found in live session',
      });
    }
    return target;
  }

  private async recordAudit(
    meetingId: string,
    actorUserId: string | null,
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
    orgId: string | undefined,
    userId: string | undefined,
    allowParticipantsToUnmute = true,
    access: HostAccessOpts = {},
  ) {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      orgId: orgId ?? access.orgId,
      userId: userId ?? access.userId,
      hostSecret: access.hostSecret,
      taskioIdentityId: access.taskioIdentityId,
    });
    const allowUnmute = allowParticipantsToUnmute !== false;
    const participants = await this.sessionService.listParticipants(meetingId);
    const skip = await this.resolveHostSkipIds(meetingId, userId ?? access.userId);
    const mutedByHost = participants
      .filter((p) => !this.shouldSkipHostMute(skip, p))
      .map((p) => p.participantId);

    for (const participant of participants) {
      if (this.shouldSkipHostMute(skip, participant)) {
        continue;
      }
      await this.applyMuteToIdentity(meeting.livekitRoom, participant.identity);
      await this.updateIdentityPolicy(
        meeting.livekitRoom,
        participant.identity,
        allowUnmute,
      );
    }

    const state = await this.sessionService.setModerationState(
      meetingId,
      meeting.organizationId,
      {
        muteAllActive: true,
        allowParticipantsToUnmute: allowUnmute,
        mutedByHost,
      },
    );
    await this.recordAudit(
      meetingId,
      userId ?? access.userId ?? meeting.hostUserId ?? null,
      'mute_all',
      null,
      {
        allowParticipantsToUnmute: allowUnmute,
        mutedParticipantIds: mutedByHost,
      },
    );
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
    orgId: string | undefined,
    userId: string | undefined,
    targetParticipantId: string | undefined,
    lockUnmute = true,
    access: HostAccessOpts & { identity?: string } = {},
  ) {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      orgId: orgId ?? access.orgId,
      userId: userId ?? access.userId,
      hostSecret: access.hostSecret,
      taskioIdentityId: access.taskioIdentityId,
    });
    const target = await this.resolveTargetParticipant(meetingId, {
      participantId: targetParticipantId,
      identity: access.identity,
    });
    const skip = await this.resolveHostSkipIds(meetingId, userId ?? access.userId);
    if (this.shouldSkipHostMute(skip, target)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot mute the meeting host',
      });
    }
    await this.applyMuteToIdentity(meeting.livekitRoom, target.identity);
    if (lockUnmute) {
      await this.updateIdentityPolicy(meeting.livekitRoom, target.identity, false);
    }
    const current = await this.sessionService.getModerationState(meetingId);
    const nextMuted = Array.from(
      new Set([...current.mutedByHost, target.participantId]),
    );
    const state = await this.sessionService.setModerationState(
      meetingId,
      meeting.organizationId,
      {
        mutedByHost: nextMuted,
        muteAllActive: current.muteAllActive || nextMuted.length > 0,
      },
    );
    await this.recordAudit(
      meetingId,
      userId ?? access.userId ?? meeting.hostUserId ?? null,
      'mute_participant',
      target.participantId,
      { lockUnmute },
    );
    await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
      type: 'meeting.participant_muted',
      participantId: target.participantId,
      identity: target.identity,
      moderation: state,
    });
    return state;
  }

  async unmuteParticipant(
    meetingId: string,
    orgId: string | undefined,
    userId: string | undefined,
    targetParticipantId: string | undefined,
    access: HostAccessOpts & { identity?: string } = {},
  ) {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      orgId: orgId ?? access.orgId,
      userId: userId ?? access.userId,
      hostSecret: access.hostSecret,
      taskioIdentityId: access.taskioIdentityId,
    });
    const target = await this.resolveTargetParticipant(meetingId, {
      participantId: targetParticipantId,
      identity: access.identity,
    });
    await this.updateIdentityPolicy(meeting.livekitRoom, target.identity, true);
    const current = await this.sessionService.getModerationState(meetingId);
    const nextMuted = current.mutedByHost.filter(
      (id) => id !== target.participantId,
    );
    const state = await this.sessionService.setModerationState(
      meetingId,
      meeting.organizationId,
      {
        mutedByHost: nextMuted,
        muteAllActive: current.muteAllActive,
      },
    );
    await this.recordAudit(
      meetingId,
      userId ?? access.userId ?? meeting.hostUserId ?? null,
      'request_unmute',
      target.participantId,
      {},
    );
    await sendLivekitRoomData(
      this.livekit,
      meeting.livekitRoom,
      {
        type: 'meeting.unmute_requested',
        participantId: target.participantId,
        identity: target.identity,
        moderation: state,
      },
      'meeting.control',
      [target.identity],
    );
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

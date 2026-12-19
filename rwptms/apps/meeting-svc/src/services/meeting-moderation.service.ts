import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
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
import { MeetingHostService } from './meeting-host.service';
import { MeetingBanService } from './meeting-ban.service';
import { verifyHostSecret } from '../utils/host-secret.util';
import {
  computeMeetingPublishSources,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';

type HostAccessOpts = {
  orgId?: string;
  userId?: string;
  hostSecret?: string;
  taskioIdentityId?: string;
};

const MUTE_ALL_CONCURRENCY = 5;

function isMicrophoneSource(source: unknown): boolean {
  const value = String(source ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  return value === 'microphone' || value === 'mic' || value === '2';
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (!items.length) return;
  let next = 0;
  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index]);
      }
    },
  );
  await Promise.all(runners);
}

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
    private readonly hostService: MeetingHostService,
    private readonly banService: MeetingBanService,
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

  private async assertHostOrCoHost(meeting: Meeting, userId: string) {
    if (await this.hostService.userCanModerate(meeting, userId)) {
      return;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host or a co-host can perform this action',
    });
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
      if (
        opts.taskioIdentityId &&
        (await this.hostService.taskioIdentityCanModerate(
          meeting,
          opts.taskioIdentityId,
        ))
      ) {
        return meeting;
      }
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
    await this.assertHostOrCoHost(meeting, opts.userId);
    return meeting;
  }

  private async resolveHostSkipIds(meetingId: string, userId?: string) {
    const skip = new Set<string>();
    if (userId) skip.add(userId);
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (meeting?.hostUserId) skip.add(meeting.hostUserId);
    const hostRows = await this.participantRepo.find({
      where: [
        { meetingId, role: 'host' },
        { meetingId, role: 'co_host' },
      ],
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

  private micTrackSidsByIdentity(
    participants: Array<Record<string, unknown>>,
  ): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const participant of participants) {
      const identity = String(participant.identity ?? '');
      if (!identity) continue;
      const tracks =
        (participant.tracks as Array<Record<string, unknown>> | undefined) ?? [];
      const sids = tracks
        .filter((track) => isMicrophoneSource(track.source ?? track.sourceName))
        .map((track) => String(track.sid ?? ''))
        .filter(Boolean);
      map.set(identity, sids);
    }
    return map;
  }

  private async muteMicTracks(
    roomName: string,
    identity: string,
    micTracks: Map<string, string[]>,
  ): Promise<void> {
    const sids = micTracks.get(identity) ?? [];
    for (const sid of sids) {
      await muteLivekitPublishedTrack(
        this.livekit,
        roomName,
        identity,
        sid,
        true,
      );
    }
  }

  private async applyMuteToIdentity(roomName: string, identity: string) {
    try {
      const participants = await listLivekitParticipants(this.livekit, roomName);
      await this.muteMicTracks(
        roomName,
        identity,
        this.micTrackSidsByIdentity(participants),
      );
    } catch (err) {
      this.logger.warn(`Mute failed for ${identity}: ${(err as Error).message}`);
    }
  }

  private async updateIdentityPolicy(
    meeting: Meeting,
    identity: string,
    allowMic: boolean,
    participantId?: string,
  ) {
    try {
      const participant = participantId
        ? await this.participantRepo.findOne({
            where: { id: participantId, meetingId: meeting.id },
          })
        : null;
      const activeHost = participant
        ? await this.hostService.isActiveHostParticipant(
            meeting.id,
            participant.id,
          )
        : false;
      const sources = computeMeetingPublishSources({
        role: activeHost ? 'host' : (participant?.role ?? 'attendee'),
        allowParticipantsToUnmute: allowMic,
        mutedByHost: !allowMic,
        screenSharePolicy: resolveScreenSharePolicy(meeting.settings),
      });
      await updateLivekitParticipantPermissions(
        this.livekit,
        meeting.livekitRoom,
        identity,
        sources.includes('microphone'),
        sources,
      );
    } catch (err) {
      this.logger.warn(
        `Permission update failed for ${identity}: ${(err as Error).message}`,
      );
    }
  }

  async getState(meetingId: string, orgId: string, userId?: string | null) {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    if (userId && !(await this.hostService.userCanModerate(meeting, userId))) {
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

    const targets = participants.filter(
      (participant) => !this.shouldSkipHostMute(skip, participant),
    );
    let livekitRows: Array<Record<string, unknown>> = [];
    try {
      livekitRows = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
    } catch (err) {
      this.logger.warn(
        `ListParticipants failed for muteAll ${meeting.id}: ${(err as Error).message}`,
      );
    }
    const micTracks = this.micTrackSidsByIdentity(livekitRows);

    await runWithConcurrency(targets, MUTE_ALL_CONCURRENCY, async (participant) => {
      try {
        try {
          await this.muteMicTracks(
            meeting.livekitRoom,
            participant.identity,
            micTracks,
          );
        } catch (err) {
          this.logger.warn(
            `Mute failed for ${participant.identity}: ${(err as Error).message}`,
          );
        }
        await this.updateIdentityPolicy(
          meeting,
          participant.identity,
          allowUnmute,
          participant.participantId,
        );
      } catch (err) {
        this.logger.warn(
          `Mute failed for ${participant.identity}: ${(err as Error).message}`,
        );
      }
    });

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
      meetingId,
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
    await this.assertHostOrCoHost(meeting, userId);
    const participants = await this.sessionService.listParticipants(meetingId);
    for (const participant of participants) {
      if (participant.userId === userId) continue;
      await this.updateIdentityPolicy(
        meeting,
        participant.identity,
        allowed,
        participant.participantId,
      );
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
      meetingId,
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
      await this.updateIdentityPolicy(
        meeting,
        target.identity,
        false,
        target.participantId,
      );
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
      meetingId,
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
    await this.updateIdentityPolicy(
      meeting,
      target.identity,
      true,
      target.participantId,
    );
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
        meetingId,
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
    orgId: string | undefined,
    userId: string | undefined,
    targetParticipantId: string,
    opts: HostAccessOpts & { ban?: boolean; identity?: string } = {},
  ) {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      orgId: orgId ?? opts.orgId,
      userId: userId ?? opts.userId,
      hostSecret: opts.hostSecret,
      taskioIdentityId: opts.taskioIdentityId,
    });
    const participant = await this.resolveKickTarget(meeting.id, {
      participantId: targetParticipantId,
      identity: opts.identity,
    });
    await this.assertCanKick(meeting, participant, {
      userId: userId ?? opts.userId,
      hostSecret: opts.hostSecret,
      taskioIdentityId: opts.taskioIdentityId,
    });

    const identities = await this.identitiesForParticipant(meeting, participant);
    if (identities.length) {
      try {
        await sendLivekitRoomData(
          this.livekit,
          meeting.livekitRoom,
          {
            type: MEETING_CONTROL_TYPES.PARTICIPANT_KICKED,
            meetingId: meeting.id,
            participantId: participant.id,
            ban: opts.ban === true,
            banned: opts.ban === true,
          },
          MEETING_CONTROL_TOPIC,
          identities,
        );
      } catch (err) {
        this.logger.warn(
          `Kick notice failed for ${participant.id}: ${(err as Error).message}`,
        );
      }
    }

    let banId: string | null = null;
    if (opts.ban === true) {
      const ban = await this.banService.banParticipant({
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        participant,
        identities,
        bannedByUserId: userId ?? opts.userId ?? meeting.hostUserId ?? null,
      });
      banId = ban.id;
    }

    for (const identity of identities) {
      await removeLivekitParticipant(
        this.livekit,
        meeting.livekitRoom,
        identity,
      );
    }

    if (participant.userId) {
      await this.sessionService.removeDevicesForUser(
        meeting.id,
        participant.userId,
      );
    }
    await this.sessionService.removeParticipant(meeting.id, participant.id);
    participant.leftAt = new Date();
    participant.lifecycleStatus = 'kicked';
    await this.participantRepo.save(participant);
    await this.recordAudit(
      meeting.id,
      userId ?? opts.userId ?? meeting.hostUserId ?? null,
      'kick_participant',
      participant.id,
      { ban: opts.ban === true, banId, identities },
    );
    return { success: true, ban: opts.ban === true, banId };
  }

  async listBans(
    meetingId: string,
    access: HostAccessOpts,
  ): Promise<{ bans: Record<string, unknown>[] }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, access);
    const bans = await this.banService.listActive(meeting.id);
    return { bans: bans.map((row) => this.banService.serialize(row)) };
  }

  async unban(
    meetingId: string,
    banId: string,
    access: HostAccessOpts,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, access);
    await this.banService.unban(meeting.id, banId);
    return { success: true };
  }

  private async resolveKickTarget(
    meetingId: string,
    opts: { participantId?: string; identity?: string },
  ): Promise<MeetingParticipant> {
    if (opts.participantId) {
      const row = await this.participantRepo.findOne({
        where: { id: opts.participantId, meetingId },
      });
      if (row) return row;
    }
    if (opts.identity) {
      const live = (await this.sessionService.listParticipants(meetingId)).find(
        (p) => p.identity === opts.identity,
      );
      if (live) {
        const row = await this.participantRepo.findOne({
          where: { id: live.participantId, meetingId },
        });
        if (row) return row;
      }
    }
    throw new RpcException({
      code: 'NOT_FOUND',
      message: 'Participant not found',
    });
  }

  private async assertCanKick(
    meeting: Meeting,
    target: MeetingParticipant,
    access: HostAccessOpts,
  ): Promise<void> {
    const targetIsHost =
      target.role === 'host' ||
      (await this.hostService.isActiveHostParticipant(meeting.id, target.id));
    if (targetIsHost) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot remove the host',
      });
    }
    const actorIsHost = await this.actorIsHost(meeting, access);
    if (!actorIsHost && target.role === 'co_host') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Co-hosts cannot remove the host or other co-hosts',
      });
    }
  }

  private async actorIsHost(
    meeting: Meeting,
    access: HostAccessOpts,
  ): Promise<boolean> {
    if (access.hostSecret) return true;
    if (access.userId) {
      const row = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: access.userId },
      });
      if (row && (await this.hostService.isActiveHostParticipant(meeting.id, row.id))) {
        return true;
      }
      return row?.role === 'host' || meeting.hostUserId === access.userId;
    }
    if (access.taskioIdentityId) {
      const row = await this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: access.taskioIdentityId,
        },
      });
      if (row && (await this.hostService.isActiveHostParticipant(meeting.id, row.id))) {
        return true;
      }
      return (
        row?.role === 'host' ||
        meeting.organizerIdentityId === access.taskioIdentityId
      );
    }
    return false;
  }

  private async identitiesForParticipant(
    meeting: Meeting,
    participant: MeetingParticipant,
  ): Promise<string[]> {
    const identities = new Set<string>();
    const roster = await this.sessionService.listParticipants(meeting.id);
    for (const row of roster) {
      if (row.participantId === participant.id && row.identity) {
        identities.add(row.identity);
      }
    }
    const session = await this.sessionService.get(meeting.id);
    for (const device of Object.values(session?.devices ?? {})) {
      if (
        device.participantId === participant.id ||
        (participant.userId && device.userId === participant.userId)
      ) {
        if (device.identity) identities.add(device.identity);
      }
    }
    if (participant.userId) {
      const devices = await this.sessionService.getDevicesForUser(
        meeting.id,
        participant.userId,
        { pruneStale: false },
      );
      for (const device of devices) {
        if (device.identity) identities.add(device.identity);
      }
    }
    try {
      const livekitParticipants = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
      for (const live of livekitParticipants) {
        const identity = String(live.identity ?? '');
        if (!identity) continue;
        const metadataRaw = live.metadata;
        if (typeof metadataRaw === 'string' && metadataRaw) {
          try {
            const metadata = JSON.parse(metadataRaw) as {
              participantId?: string;
              userId?: string;
            };
            if (metadata.participantId === participant.id) {
              identities.add(identity);
            }
            if (participant.userId && metadata.userId === participant.userId) {
              identities.add(identity);
            }
          } catch {
            /* ignore malformed metadata */
          }
        }
        if (
          identity === `guest-${participant.id}` ||
          identity === `host-${participant.id}` ||
          identity === `user-${participant.id}` ||
          (participant.userId &&
            (identity === `u:${participant.userId}` ||
              identity.startsWith(`u:${participant.userId}:s:`)))
        ) {
          identities.add(identity);
        }
      }
    } catch {
      /* LiveKit list is best-effort */
    }
    if (!identities.size) {
      if (participant.identityType === 'GUEST') {
        identities.add(`guest-${participant.id}`);
      } else if (participant.role === 'host' && !participant.userId) {
        identities.add(`host-${participant.id}`);
      } else if (participant.userId) {
        identities.add(`u:${participant.userId}`);
      } else {
        identities.add(`user-${participant.id}`);
      }
    }
    return [...identities];
  }
}

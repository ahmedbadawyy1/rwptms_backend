import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  updateLivekitParticipantGrant,
  type LivekitConfig,
} from '@rwptms/shared';
import { mergeLivekitParticipantMetadata } from '../utils/livekit-metadata.util';
import { Meeting, MeetingParticipant } from '../entities';
import { verifyHostSecret } from '../utils/host-secret.util';
import { MeetingHostService } from './meeting-host.service';
import { MeetingSessionService } from './meeting-session.service';
import {
  computeMeetingPublishSources,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';

export type CohostAccessOpts = {
  orgId?: string;
  userId?: string;
  hostSecret?: string;
  taskioIdentityId?: string;
};

@Injectable()
export class MeetingCohostService {
  private readonly logger = new Logger(MeetingCohostService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly sessionService: MeetingSessionService,
    private readonly hostService: MeetingHostService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  async promote(
    meetingId: string,
    participantId: string,
    access: CohostAccessOpts,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireActiveHost(meetingId, access);
    const participant = await this.requireParticipant(meeting.id, participantId);
    if (await this.hostService.isActiveHostParticipant(meeting.id, participant.id)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot assign the host as a co-host',
      });
    }
    if (participant.role === 'host') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot assign the host as a co-host',
      });
    }
    participant.role = 'co_host';
    await this.participantRepo.save(participant);
    await this.syncCoHostIds(meeting.id, participant.id, true);
    await this.applyLivekitRole(meeting, participant, 'co_host');
    await this.broadcastRoleChanged(meeting, participant, 'co_host');
    return this.serialize(participant);
  }

  async demote(
    meetingId: string,
    participantId: string,
    access: CohostAccessOpts,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.requireActiveHost(meetingId, access);
    const participant = await this.requireParticipant(meeting.id, participantId);
    if (await this.hostService.isActiveHostParticipant(meeting.id, participant.id)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot demote the host',
      });
    }
    if (participant.role !== 'co_host') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Participant is not a co-host',
      });
    }
    participant.role = 'attendee';
    await this.participantRepo.save(participant);
    await this.syncCoHostIds(meeting.id, participant.id, false);
    await this.applyLivekitRole(meeting, participant, 'attendee');
    await this.broadcastRoleChanged(meeting, participant, 'attendee');
    return this.serialize(participant);
  }

  private async requireActiveHost(
    meetingId: string,
    access: CohostAccessOpts,
  ): Promise<Meeting> {
    const meeting = await this.meetingRepo.findOne({
      where: access.orgId
        ? { id: meetingId, organizationId: access.orgId }
        : { id: meetingId },
      relations: ['participants'],
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return meeting;
    }
    if (
      access.userId &&
      (await this.hostService.userIsActiveHost(meeting, access.userId))
    ) {
      return meeting;
    }
    if (
      access.taskioIdentityId &&
      (await this.hostService.taskioIdentityIsActiveHost(
        meeting,
        access.taskioIdentityId,
      ))
    ) {
      return meeting;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host can assign co-hosts',
    });
  }

  private async requireParticipant(
    meetingId: string,
    participantId: string,
  ): Promise<MeetingParticipant> {
    const participant = await this.participantRepo.findOne({
      where: { id: participantId, meetingId },
    });
    if (!participant) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found',
      });
    }
    return participant;
  }

  private async syncCoHostIds(
    meetingId: string,
    participantId: string,
    add: boolean,
  ): Promise<void> {
    const state = await this.hostService.getOrEnsureHostState(meetingId);
    const ids = new Set(state?.coHostParticipantIds ?? []);
    if (add) ids.add(participantId);
    else ids.delete(participantId);
    await this.hostService.setCoHostParticipantIds(meetingId, [...ids]);
  }

  private async applyLivekitRole(
    meeting: Meeting,
    participant: MeetingParticipant,
    role: 'co_host' | 'attendee',
  ): Promise<void> {
    const identities = await this.identitiesForParticipant(meeting.id, participant);
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const sources = computeMeetingPublishSources({
      role,
      allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
      mutedByHost: moderation.mutedByHost.includes(participant.id),
      screenSharePolicy: resolveScreenSharePolicy(meeting.settings),
    });
    for (const identity of identities) {
      try {
        await updateLivekitParticipantGrant(
          this.livekit,
          meeting.livekitRoom,
          identity,
          {
            metadata: await mergeLivekitParticipantMetadata(
              this.livekit,
              meeting.livekitRoom,
              identity,
              {
                role,
                participantId: participant.id,
                identityType: participant.identityType,
              },
            ),
            roomAdmin: role === 'co_host',
            canPublishSources: sources,
          },
        );
      } catch (err) {
        this.logger.warn(
          `LiveKit co-host grant failed for ${identity}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async identitiesForParticipant(
    meetingId: string,
    participant: MeetingParticipant,
  ): Promise<string[]> {
    const identities = new Set<string>();
    const roster = await this.sessionService.listParticipants(meetingId);
    for (const row of roster) {
      if (row.participantId === participant.id && row.identity) {
        identities.add(row.identity);
      }
    }
    if (participant.userId) {
      const devices = await this.sessionService.getDevicesForUser(
        meetingId,
        participant.userId,
        { pruneStale: false },
      );
      for (const device of devices) {
        if (device.identity) identities.add(device.identity);
      }
    }
    if (!identities.size) {
      if (participant.identityType === 'GUEST') {
        identities.add(`guest-${participant.id}`);
      } else if (participant.userId) {
        identities.add(`u:${participant.userId}`);
      } else if (participant.role === 'host') {
        identities.add(`host-${participant.id}`);
      } else {
        identities.add(`user-${participant.id}`);
      }
    }
    return [...identities];
  }

  private async broadcastRoleChanged(
    meeting: Meeting,
    participant: MeetingParticipant,
    role: 'co_host' | 'attendee',
  ): Promise<void> {
    const identities = await this.identitiesForParticipant(
      meeting.id,
      participant,
    );
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.ROLE_CHANGED,
          meetingId: meeting.id,
          participantId: participant.id,
          identity: identities[0] ?? null,
          role,
        },
        MEETING_CONTROL_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `role_changed broadcast failed: ${(err as Error).message}`,
      );
    }
  }

  private serialize(participant: MeetingParticipant): Record<string, unknown> {
    return {
      participantId: participant.id,
      role: participant.role,
      userId: participant.userId,
      taskioIdentityId: participant.taskioIdentityId,
      displayName: participant.displayName,
    };
  }
}

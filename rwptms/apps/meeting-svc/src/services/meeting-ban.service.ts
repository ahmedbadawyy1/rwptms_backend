import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { IsNull, Repository } from 'typeorm';
import { MeetingBan, MeetingParticipant } from '../entities';
import { RedisService } from './redis.service';

function meetingBansKey(meetingId: string): string {
  return `meeting:bans:${meetingId}`;
}

const BAN_TTL_SEC = (4 * 60 + 10) * 60;

export function banKeysForParticipant(
  participant: Pick<
    MeetingParticipant,
    | 'id'
    | 'userId'
    | 'taskioIdentityId'
    | 'identityType'
    | 'email'
    | 'externalProvider'
    | 'externalSubjectId'
    | 'role'
    | 'guestDeviceHash'
  >,
  identities: string[] = [],
): string[] {
  const keys = new Set<string>();
  keys.add(participant.id);
  if (participant.userId) keys.add(participant.userId);
  if (participant.taskioIdentityId) keys.add(participant.taskioIdentityId);
  if (participant.identityType === 'GUEST') {
    keys.add(`guest-${participant.id}`);
  }
  if (participant.role === 'host') {
    keys.add(`host-${participant.id}`);
  }
  const email = participant.email?.trim().toLowerCase();
  if (email) keys.add(`email:${email}`);
  if (participant.externalProvider && participant.externalSubjectId) {
    keys.add(
      `external:${participant.externalProvider}:${participant.externalSubjectId}`,
    );
  }
  if (participant.guestDeviceHash) {
    keys.add(`guestdevice:${participant.guestDeviceHash}`);
  }
  for (const identity of identities) {
    if (identity?.trim()) keys.add(identity.trim());
  }
  return [...keys];
}

@Injectable()
export class MeetingBanService {
  constructor(
    private readonly redis: RedisService,
    @InjectRepository(MeetingBan)
    private readonly banRepo: Repository<MeetingBan>,
  ) {}

  async assertNotBanned(
    meetingId: string,
    participant: MeetingParticipant,
    identities: string[] = [],
  ): Promise<void> {
    const keys = banKeysForParticipant(participant, identities);
    if (await this.isAnyKeyBanned(meetingId, keys)) {
      throw new RpcException({
        code: 'PARTICIPANT_BANNED',
        message: 'You are banned from this meeting',
      });
    }
  }

  async isAnyKeyBanned(meetingId: string, keys: string[]): Promise<boolean> {
    await this.hydrateRedis(meetingId);
    for (const member of keys) {
      if (!member) continue;
      const banned = await this.redis
        .sismember(meetingBansKey(meetingId), member)
        .catch(() => false);
      if (banned) return true;
    }
    const active = await this.banRepo.find({
      where: { meetingId, liftedAt: IsNull() },
    });
    const bannedKeys = new Set(
      active.flatMap((row) => this.keysFromBan(row)),
    );
    return keys.some((key) => bannedKeys.has(key));
  }

  async banParticipant(opts: {
    meetingId: string;
    organizationId: string;
    participant: MeetingParticipant;
    identities?: string[];
    bannedByUserId?: string | null;
    bannedByParticipantId?: string | null;
  }): Promise<MeetingBan> {
    const existing = await this.banRepo.findOne({
      where: {
        meetingId: opts.meetingId,
        participantId: opts.participant.id,
        liftedAt: IsNull(),
      },
    });
    const identities = [
      ...(opts.identities ?? []),
      ...(opts.participant.guestDeviceHash
        ? [`guestdevice:${opts.participant.guestDeviceHash}`]
        : []),
    ];
    let row = existing;
    if (row) {
      row.identities = [...new Set([...(row.identities ?? []), ...identities])];
      await this.banRepo.save(row);
    } else {
      row = await this.banRepo.save(
        this.banRepo.create({
          meetingId: opts.meetingId,
          organizationId: opts.organizationId,
          participantId: opts.participant.id,
          userId: opts.participant.userId,
          taskioIdentityId: opts.participant.taskioIdentityId,
          identity:
            identities[0] ??
            (opts.participant.identityType === 'GUEST'
              ? `guest-${opts.participant.id}`
              : opts.participant.userId
                ? `u:${opts.participant.userId}`
                : `user-${opts.participant.id}`),
          email: opts.participant.email?.trim().toLowerCase() ?? null,
          externalProvider: opts.participant.externalProvider,
          externalSubjectId: opts.participant.externalSubjectId,
          identities,
          bannedByUserId: opts.bannedByUserId ?? null,
          bannedByParticipantId: opts.bannedByParticipantId ?? null,
          liftedAt: null,
        }),
      );
    }
    const keys = banKeysForParticipant(opts.participant, opts.identities ?? []);
    await this.redis.sadd(meetingBansKey(opts.meetingId), ...keys);
    await this.redis.expire(meetingBansKey(opts.meetingId), BAN_TTL_SEC);
    return row;
  }

  async listActive(meetingId: string): Promise<MeetingBan[]> {
    return this.banRepo.find({
      where: { meetingId, liftedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  async unban(meetingId: string, banId: string): Promise<MeetingBan> {
    const row = await this.banRepo.findOne({
      where: { id: banId, meetingId },
    });
    if (!row || row.liftedAt) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Ban not found',
      });
    }
    row.liftedAt = new Date();
    await this.banRepo.save(row);
    await this.rebuildRedis(meetingId);
    return row;
  }

  serialize(row: MeetingBan): Record<string, unknown> {
    return {
      id: row.id,
      meetingId: row.meetingId,
      participantId: row.participantId,
      userId: row.userId,
      taskioIdentityId: row.taskioIdentityId,
      identity: row.identity,
      email: row.email,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private keysFromBan(row: MeetingBan): string[] {
    const keys = [row.participantId];
    if (row.userId) keys.push(row.userId);
    if (row.taskioIdentityId) keys.push(row.taskioIdentityId);
    if (row.identity) keys.push(row.identity);
    if (row.email) keys.push(`email:${row.email.toLowerCase()}`);
    if (row.externalProvider && row.externalSubjectId) {
      keys.push(`external:${row.externalProvider}:${row.externalSubjectId}`);
    }
    if (row.identity?.startsWith('guest-') || !row.userId) {
      keys.push(`guest-${row.participantId}`);
    }
    for (const identity of row.identities ?? []) {
      if (identity?.trim()) keys.push(identity.trim());
    }
    return keys;
  }

  private async hydrateRedis(meetingId: string): Promise<void> {
    const exists = await this.redis
      .exists(meetingBansKey(meetingId))
      .catch(() => false);
    if (exists) return;
    await this.rebuildRedis(meetingId);
  }

  private async rebuildRedis(meetingId: string): Promise<void> {
    const key = meetingBansKey(meetingId);
    await this.redis.del(key).catch(() => undefined);
    const active = await this.banRepo.find({
      where: { meetingId, liftedAt: IsNull() },
    });
    const members = [...new Set(active.flatMap((row) => this.keysFromBan(row)))];
    if (!members.length) return;
    await this.redis.sadd(key, ...members);
    await this.redis.expire(key, BAN_TTL_SEC);
  }
}

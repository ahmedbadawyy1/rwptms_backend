import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { NATS_PATTERNS } from '@rwptms/shared';
import { OrgMeetPolicy } from '../entities';
import { PERSONAL_MEET_ORG_ID } from '../constants/meeting.enums';
import { RedisService } from './redis.service';

const NESTED_RPC_TIMEOUT_MS = 3_000;
/** Within the required 60–300s window. */
export const ORG_MEET_POLICY_CACHE_TTL_SEC = 180;
export const ORG_MEET_POLICY_CACHE_PREFIX = 'meet:policy:';

export interface OrgMeetPolicyPatch {
  meetEnabled?: boolean;
  allowInstantMeetings?: boolean;
  allowPublicGuestJoin?: boolean;
  allowOpenLinksWithoutPasscode?: boolean;
  defaultPasscodeEnabled?: boolean;
  defaultWaitingRoomEnabled?: boolean;
  allowGuestChat?: boolean;
  allowGuestAttachments?: boolean;
  allowCloudRecording?: boolean;
  allowWhiteboard?: boolean;
  allowLiveNotes?: boolean;
  maxConcurrentLiveMeetings?: number | null;
}

export interface EffectiveMeetPolicyFlag {
  enabled: boolean;
  lockedByPlan: boolean;
  lockedByOrg: boolean;
}

export interface EffectiveMeetPolicy {
  organizationId: string;
  meetEnabled: EffectiveMeetPolicyFlag;
  allowInstantMeetings: EffectiveMeetPolicyFlag;
  allowPublicGuestJoin: EffectiveMeetPolicyFlag;
  allowOpenLinksWithoutPasscode: EffectiveMeetPolicyFlag;
  defaultPasscodeEnabled: boolean;
  defaultWaitingRoomEnabled: boolean;
  allowGuestChat: EffectiveMeetPolicyFlag;
  allowGuestAttachments: EffectiveMeetPolicyFlag;
  allowCloudRecording: EffectiveMeetPolicyFlag;
  allowWhiteboard: EffectiveMeetPolicyFlag;
  allowLiveNotes: EffectiveMeetPolicyFlag;
  maxConcurrentLiveMeetings: number | null;
  raw: OrgMeetPolicy;
}

@Injectable()
export class OrgMeetPolicyService {
  private readonly logger = new Logger(OrgMeetPolicyService.name);

  constructor(
    @InjectRepository(OrgMeetPolicy)
    private readonly policyRepo: Repository<OrgMeetPolicy>,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    private readonly redis: RedisService,
  ) {}

  policyCacheKey(orgId: string): string {
    return `${ORG_MEET_POLICY_CACHE_PREFIX}${orgId}`;
  }

  async invalidateCache(orgId: string): Promise<void> {
    try {
      await this.redis.del(this.policyCacheKey(orgId));
    } catch (err) {
      this.logger.warn(
        `Org meet policy cache invalidate failed: ${(err as Error).message}`,
      );
    }
  }

  private defaultPolicy(orgId: string): OrgMeetPolicy {
    return this.policyRepo.create({
      organizationId: orgId,
      meetEnabled: true,
      allowInstantMeetings: true,
      allowPublicGuestJoin: true,
      allowOpenLinksWithoutPasscode: true,
      defaultPasscodeEnabled: false,
      defaultWaitingRoomEnabled: false,
      allowGuestChat: true,
      allowGuestAttachments: true,
      allowCloudRecording: true,
      allowWhiteboard: true,
      allowLiveNotes: true,
      maxConcurrentLiveMeetings: null,
    });
  }

  async getOrCreate(orgId: string): Promise<OrgMeetPolicy> {
    let row = await this.policyRepo.findOne({ where: { organizationId: orgId } });
    if (!row) {
      row = await this.policyRepo.save(this.defaultPolicy(orgId));
    }
    return row;
  }

  private async planAllows(orgId: string, featureKey: string): Promise<boolean> {
    // Personal Meet org has no billing tenant — treat all Meet features as allowed.
    if (orgId === PERSONAL_MEET_ORG_ID) return true;
    try {
      const result = await firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.CHECK_FEATURE, { orgId, featureKey })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      return Boolean(result?.allowed);
    } catch {
      return true;
    }
  }

  private flag(
    orgOn: boolean,
    planOn: boolean,
  ): EffectiveMeetPolicyFlag {
    return {
      enabled: orgOn && planOn,
      lockedByPlan: !planOn,
      lockedByOrg: !orgOn,
    };
  }

  async getEffective(orgId: string): Promise<EffectiveMeetPolicy> {
    try {
      const cached = await this.redis.get(this.policyCacheKey(orgId));
      if (cached) {
        return JSON.parse(cached) as EffectiveMeetPolicy;
      }
    } catch (err) {
      this.logger.warn(
        `Org meet policy cache read failed: ${(err as Error).message}`,
      );
    }

    const raw = await this.getOrCreate(orgId);
    const [
      planMeet,
      planChat,
      planAttachments,
      planRecording,
      planWhiteboard,
      planLiveDoc,
    ] = await Promise.all([
      this.planAllows(orgId, 'collab.meetings'),
      this.planAllows(orgId, 'collab.meetings.chat'),
      this.planAllows(orgId, 'collab.meetings.attachments'),
      this.planAllows(orgId, 'collab.meetings.recording'),
      this.planAllows(orgId, 'collab.meetings.whiteboard'),
      this.planAllows(orgId, 'collab.meetings.livedoc'),
    ]);

    const effective: EffectiveMeetPolicy = {
      organizationId: orgId,
      meetEnabled: this.flag(raw.meetEnabled, planMeet),
      allowInstantMeetings: this.flag(raw.allowInstantMeetings, planMeet),
      allowPublicGuestJoin: this.flag(raw.allowPublicGuestJoin, planMeet),
      allowOpenLinksWithoutPasscode: this.flag(
        raw.allowOpenLinksWithoutPasscode,
        planMeet,
      ),
      defaultPasscodeEnabled: raw.defaultPasscodeEnabled,
      defaultWaitingRoomEnabled: raw.defaultWaitingRoomEnabled,
      allowGuestChat: this.flag(raw.allowGuestChat, planChat),
      allowGuestAttachments: this.flag(raw.allowGuestAttachments, planAttachments),
      allowCloudRecording: this.flag(raw.allowCloudRecording, planRecording),
      allowWhiteboard: this.flag(raw.allowWhiteboard, planWhiteboard),
      allowLiveNotes: this.flag(raw.allowLiveNotes, planLiveDoc),
      maxConcurrentLiveMeetings: raw.maxConcurrentLiveMeetings,
      raw,
    };
    try {
      await this.redis.set(
        this.policyCacheKey(orgId),
        JSON.stringify(effective),
        ORG_MEET_POLICY_CACHE_TTL_SEC,
      );
    } catch (err) {
      this.logger.warn(
        `Org meet policy cache write failed: ${(err as Error).message}`,
      );
    }
    return effective;
  }

  async update(orgId: string, patch: OrgMeetPolicyPatch): Promise<EffectiveMeetPolicy> {
    const row = await this.getOrCreate(orgId);
    Object.assign(row, patch);
    await this.policyRepo.save(row);
    await this.invalidateCache(orgId);
    return this.getEffective(orgId);
  }

  assertMemberMeetEnabled(effective: EffectiveMeetPolicy): void {
    if (!effective.meetEnabled.enabled) {
      throw new RpcException({
        code: effective.meetEnabled.lockedByPlan
          ? 'FEATURE_NOT_AVAILABLE'
          : 'MEET_ORG_DISABLED',
        message: 'Meetings are disabled for this organization',
      });
    }
  }

  assertInstantAllowed(effective: EffectiveMeetPolicy): void {
    this.assertMemberMeetEnabled(effective);
    if (!effective.allowInstantMeetings.enabled) {
      throw new RpcException({
        code: effective.allowInstantMeetings.lockedByPlan
          ? 'FEATURE_NOT_AVAILABLE'
          : 'MEET_POLICY_LOCKED',
        message: 'Instant meetings are disabled by organization policy',
      });
    }
  }

  assertGuestJoinAllowed(effective: EffectiveMeetPolicy): void {
    if (!effective.allowPublicGuestJoin.enabled) {
      throw new RpcException({
        code: effective.allowPublicGuestJoin.lockedByPlan
          ? 'FEATURE_NOT_AVAILABLE'
          : 'MEET_POLICY_LOCKED',
        message: 'Public guest join is disabled for this organization',
      });
    }
  }

  resolvePasscodeEnabledForCreate(
    effective: EffectiveMeetPolicy,
    explicit?: boolean,
    kind: 'scheduled' | 'instant' = 'scheduled',
  ): boolean {
    if (explicit !== undefined) {
      if (explicit === false) return false;
      return true;
    }
    if (!effective.allowOpenLinksWithoutPasscode.enabled) {
      return true;
    }
    if (kind === 'instant' && effective.defaultWaitingRoomEnabled) {
      return effective.defaultPasscodeEnabled;
    }
    return effective.defaultPasscodeEnabled;
  }

  resolveWaitingRoomForCreate(
    effective: EffectiveMeetPolicy,
    explicit?: boolean,
    kind: 'scheduled' | 'instant' = 'scheduled',
  ): boolean {
    if (explicit !== undefined) return explicit;
    if (kind === 'instant') return true;
    return effective.defaultWaitingRoomEnabled;
  }
}

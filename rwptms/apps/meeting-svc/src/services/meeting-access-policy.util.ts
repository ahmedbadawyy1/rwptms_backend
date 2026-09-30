import type {
  MeetAccessMode,
  MeetingAccessPolicy,
} from '../constants/meeting.enums';
import {
  DEFAULT_MEET_ACCESS_POLICY,
  MEET_ACCESS_MODES,
} from '../constants/meeting.enums';
import { RpcException } from '@nestjs/microservices';
import type { Meeting } from '../entities';

export function normalizeAccessPolicy(
  raw: Partial<MeetingAccessPolicy> | null | undefined,
): MeetingAccessPolicy {
  const base = { ...DEFAULT_MEET_ACCESS_POLICY };
  if (!raw || typeof raw !== 'object') return base;
  const mode = raw.mode;
  if (mode && (MEET_ACCESS_MODES as readonly string[]).includes(mode)) {
    base.mode = mode as MeetAccessMode;
  }
  if (typeof raw.allowGuests === 'boolean') base.allowGuests = raw.allowGuests;
  if (typeof raw.allowExternalWithoutAccount === 'boolean') {
    base.allowExternalWithoutAccount = raw.allowExternalWithoutAccount;
  }
  if (typeof raw.requireAuthentication === 'boolean') {
    base.requireAuthentication = raw.requireAuthentication;
  }
  if (base.mode === 'anyone_with_link_approval') {
    base.allowGuests = base.allowGuests ?? true;
  }
  return base;
}

export function meetingAccessPolicy(meeting: Meeting): MeetingAccessPolicy {
  return normalizeAccessPolicy(meeting.accessPolicy);
}

export function assertGuestJoinAllowed(policy: MeetingAccessPolicy): void {
  if (!policy.allowGuests && policy.mode !== 'taskio_only') {
    if (policy.requireAuthentication) {
      throwAccessDenied('Guest join is disabled for this meeting');
    }
  }
  if (policy.mode === 'taskio_only' || policy.mode === 'invited_only') {
    throwAccessDenied('This meeting requires an invitation or Taskio sign-in');
  }
}

export function assertTaskioIdentityRequired(
  policy: MeetingAccessPolicy,
  hasIdentity: boolean,
): void {
  if (policy.requireAuthentication || policy.mode === 'taskio_only') {
    if (!hasIdentity) {
      throwAccessDenied('Taskio sign-in is required for this meeting');
    }
  }
}

function throwAccessDenied(message: string): never {
  throw new RpcException({ code: 'MEET_ACCESS_DENIED', message });
}

export function waitingRequiredByPolicy(policy: MeetingAccessPolicy): boolean {
  return (
    policy.mode === 'anyone_with_link_approval' ||
    (policy.allowGuests && policy.mode === 'anyone_with_link')
  );
}

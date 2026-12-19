import { RpcException } from '@nestjs/microservices';
import {
  hashPasscode,
  passcodeNeedsRehash,
  verifyPasscode,
} from '@rwptms/shared';
import type { Meeting } from '../entities';
import type { RedisService } from './redis.service';

const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_WINDOW_SEC = 600;

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function passcodeLockoutMaxFailures(): number {
  return positiveInt(process.env.PASSCODE_LOCKOUT_MAX_FAILURES, DEFAULT_MAX_FAILURES);
}

export function passcodeLockoutWindowSec(): number {
  return positiveInt(process.env.PASSCODE_LOCKOUT_WINDOW_SEC, DEFAULT_WINDOW_SEC);
}

export function passcodeLockoutKeys(
  meetingId: string,
  callerKey: string,
): { failKey: string; lockKey: string } {
  const caller = callerKey.replace(/[^a-zA-Z0-9:._-]/g, '_').slice(0, 128) || 'unknown';
  return {
    failKey: `meeting:passcode-fail:${meetingId}:${caller}`,
    lockKey: `meeting:passcode-lock:${meetingId}:${caller}`,
  };
}

export async function assertMeetingPasscode(opts: {
  redis: RedisService;
  meeting: Meeting;
  passcode?: string;
  callerKey: string;
  saveMeeting: (meeting: Meeting) => Promise<unknown>;
}): Promise<void> {
  const { redis, meeting, passcode, callerKey, saveMeeting } = opts;
  const { failKey, lockKey } = passcodeLockoutKeys(meeting.id, callerKey);
  const windowSec = passcodeLockoutWindowSec();
  const maxFailures = passcodeLockoutMaxFailures();

  try {
    if (await redis.exists(lockKey)) {
      throw new RpcException({
        code: 'PASSCODE_LOCKED',
        message: 'Too many incorrect passcode attempts. Try again later.',
      });
    }
  } catch (err) {
    if (err instanceof RpcException) throw err;
  }

  if (!passcode || !verifyPasscode(passcode, meeting.passcodeHash)) {
    try {
      const failures = await redis.incr(failKey);
      if (failures === 1) {
        await redis.expire(failKey, windowSec);
      }
      if (failures >= maxFailures) {
        await redis.set(lockKey, '1', windowSec);
        throw new RpcException({
          code: 'PASSCODE_LOCKED',
          message: 'Too many incorrect passcode attempts. Try again later.',
        });
      }
    } catch (err) {
      if (err instanceof RpcException) throw err;
    }
    throw new RpcException({
      code: 'INVALID_PASSCODE',
      message: 'Invalid meeting passcode',
    });
  }

  try {
    await redis.del(failKey);
    await redis.del(lockKey);
  } catch {
    /* lockout bookkeeping is best-effort after a valid passcode */
  }

  if (passcodeNeedsRehash(meeting.passcodeHash)) {
    meeting.passcodeHash = hashPasscode(passcode);
    await saveMeeting(meeting);
  }
}

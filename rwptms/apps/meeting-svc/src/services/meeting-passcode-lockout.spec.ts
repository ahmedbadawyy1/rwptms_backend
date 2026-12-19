import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import { RpcException } from '@nestjs/microservices';
import { hashPasscode } from '@rwptms/shared';
import { Meeting } from '../entities';
import {
  assertMeetingPasscode,
  passcodeLockoutKeys,
} from './meeting-passcode-lockout';
import { RedisService } from './redis.service';

function redisService(): RedisService {
  return new RedisService({
    get: (key: string) =>
      key === 'REDIS_URL'
        ? process.env.REDIS_URL ?? 'redis://localhost:6379'
        : undefined,
  } as ConfigService);
}

describe('meeting passcode lockout and upgrade', () => {
  let redis: RedisService;

  beforeAll(() => {
    redis = redisService();
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  function meeting(passcodeHash: string): Meeting {
    return {
      id: randomUUID(),
      passcodeHash,
    } as Meeting;
  }

  it('verifies a legacy hash and stores the new scrypt format after success', async () => {
    const row = meeting(createHash('sha256').update('482913').digest('hex'));
    const saveMeeting = jest.fn(async (next: Meeting) => next);

    await assertMeetingPasscode({
      redis,
      meeting: row,
      passcode: '482913',
      callerKey: 'user:u1',
      saveMeeting,
    });

    expect(saveMeeting).toHaveBeenCalledTimes(1);
    expect(row.passcodeHash?.startsWith('scrypt$')).toBe(true);
    expect(row.passcodeHash).not.toBe(hashPasscode('482913'));
  });

  it('locks the meeting for the caller after repeated wrong passcodes', async () => {
    const row = meeting(hashPasscode('482913'));
    const callerKey = `ip:${randomUUID()}`;
    const saveMeeting = jest.fn();
    const keys = passcodeLockoutKeys(row.id, callerKey);

    for (let i = 0; i < 4; i += 1) {
      await expect(
        assertMeetingPasscode({
          redis,
          meeting: row,
          passcode: '000000',
          callerKey,
          saveMeeting,
        }),
      ).rejects.toBeInstanceOf(RpcException);
    }

    try {
      await assertMeetingPasscode({
        redis,
        meeting: row,
        passcode: '000000',
        callerKey,
        saveMeeting,
      });
      throw new Error('expected lockout');
    } catch (err) {
      expect((err as RpcException).getError()).toEqual(
        expect.objectContaining({ code: 'PASSCODE_LOCKED' }),
      );
    }

    await expect(
      assertMeetingPasscode({
        redis,
        meeting: row,
        passcode: '482913',
        callerKey,
        saveMeeting,
      }),
    ).rejects.toEqual(
      expect.objectContaining({
        error: expect.objectContaining({ code: 'PASSCODE_LOCKED' }),
      }),
    );

    await redis.del(keys.failKey);
    await redis.del(keys.lockKey);
  });
});

import { RpcException } from '@nestjs/microservices';
import { createHmac } from 'crypto';
import { RecordValidatorService } from './record-validator.service';

describe('RecordValidatorService', () => {
  const installationRepo = {
    findOne: jest.fn(),
  };
  const redis = {
    get: jest.fn(),
    setex: jest.fn(),
  };
  const eventClient = {
    emit: jest.fn(),
  };

  const svc = new RecordValidatorService(
    installationRepo as never,
    redis as never,
    eventClient as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    installationRepo.findOne.mockResolvedValue({
      id: 'inst-1',
      userId: 'u1',
      organizationId: 'o1',
      isActive: true,
      signingKeyHash: 'secret-key',
    });
    redis.get.mockResolvedValue(null);
    redis.setex.mockResolvedValue('OK');
  });

  it('rejects batch when clock drift exceeds 60s', async () => {
    const futureTs = new Date(Date.now() + 120_000).toISOString();
    await expect(
      svc.validateBatch({
        userId: 'u1',
        orgId: 'o1',
        workSessionId: 'ws1',
        agentTimestamp: futureTs,
        records: [],
      }),
    ).rejects.toBeInstanceOf(RpcException);
    expect(eventClient.emit).toHaveBeenCalledWith(
      'tamper.detected',
      expect.objectContaining({ type: 'CLOCK_DRIFT' }),
    );
  });

  it('rejects bad signature and accepts valid signature', async () => {
    const startedAt = '2026-03-14T21:00:00.000Z';
    const endedAt = '2026-03-14T21:00:05.000Z';
    const bad = {
      appName: 'VS Code',
      activityType: 'active' as const,
      startedAt,
      endedAt,
      durationSecs: 5,
      sequenceNumber: 1,
      signature: 'deadbeef',
    };
    const good = {
      appName: 'Slack',
      activityType: 'idle' as const,
      startedAt,
      endedAt,
      durationSecs: 5,
      sequenceNumber: 2,
      signature: 'a'.repeat(64),
    };

    // Compute valid signature for "good" record using service private contract.
    const payload = [
      'u1',
      'ws1',
      good.appName,
      good.activityType,
      good.startedAt,
      good.endedAt,
      good.durationSecs.toString(),
      good.sequenceNumber.toString(),
    ].join('|');
    good.signature = createHmac('sha256', 'secret-key')
      .update(payload)
      .digest('hex');

    const result = await svc.validateBatch({
      userId: 'u1',
      orgId: 'o1',
      workSessionId: 'ws1',
      records: [bad, good],
    });

    expect(result.accepted).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.errors.join(' ')).toContain('INVALID_SIGNATURE');
    expect(eventClient.emit).toHaveBeenCalledWith(
      'tamper.detected',
      expect.objectContaining({ type: 'INVALID_SIGNATURE' }),
    );
  });

  it('flags sequence gaps as rejected records', async () => {
    installationRepo.findOne.mockResolvedValue({
      id: 'inst-1',
      userId: 'u1',
      organizationId: 'o1',
      isActive: true,
      signingKeyHash: null,
    });
    const record1 = {
      appName: 'VS Code',
      activityType: 'active' as const,
      startedAt: '2026-03-14T21:00:00.000Z',
      endedAt: '2026-03-14T21:00:05.000Z',
      durationSecs: 5,
      sequenceNumber: 5,
    };
    const record2 = {
      ...record1,
      sequenceNumber: 7,
    };

    const result = await svc.validateBatch({
      userId: 'u1',
      orgId: 'o1',
      workSessionId: 'ws1',
      records: [record1, record2],
    });

    expect(result.accepted).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.errors.join(' ')).toContain('SEQUENCE_GAP');
  });
});

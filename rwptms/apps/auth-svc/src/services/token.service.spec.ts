import { generateKeyPairSync } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import { RefreshToken } from '../entities/refresh-token.entity';
import { RedisService } from './redis.service';
import {
  SessionManagementError,
  TokenService,
} from './token.service';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function signRefresh(userId: string, sessionId: string): string {
  return jwt.sign(
    {
      sub: userId,
      org: 'org-1',
      role: 'employee',
      jti: sessionId,
      type: 'refresh',
    },
    privateKey,
    { algorithm: 'RS256', expiresIn: '7d' },
  );
}

describe('TokenService session management', () => {
  let service: TokenService;
  let refreshRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let redis: {
    smembers: jest.Mock;
    set: jest.Mock;
    srem: jest.Mock;
    sadd: jest.Mock;
    expire: jest.Mock;
  };

  beforeEach(async () => {
    refreshRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 2 }),
    };
    redis = {
      smembers: jest
        .fn()
        .mockResolvedValue(['access-a', 'access-b', 'access-c']),
      set: jest.fn().mockResolvedValue(undefined),
      srem: jest.fn().mockResolvedValue(undefined),
      sadd: jest.fn().mockResolvedValue(undefined),
      expire: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokenService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              if (key === 'JWT_ACCESS_SECRET') return privateKey;
              if (key === 'JWT_PUBLIC_KEY') return publicKey;
              return undefined;
            },
          },
        },
        { provide: RedisService, useValue: redis },
        { provide: getRepositoryToken(RefreshToken), useValue: refreshRepo },
      ],
    }).compile();

    service = module.get(TokenService);
  });

  it('lists only non-revoked, non-expired sessions', async () => {
    const future = new Date(Date.now() + 60_000);
    const past = new Date(Date.now() - 60_000);
    refreshRepo.find.mockResolvedValue([
      {
        id: 'sess-current',
        ipAddress: '1.1.1.1',
        userAgent: 'Chrome',
        createdAt: new Date('2026-06-06T10:00:00Z'),
        expiresAt: future,
        revokedAt: null,
      },
      {
        id: 'sess-old',
        ipAddress: null,
        userAgent: null,
        createdAt: new Date('2026-06-05T10:00:00Z'),
        expiresAt: past,
        revokedAt: null,
      },
    ]);

    const rows = await service.listActiveSessions('user-1', 'sess-current');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('sess-current');
    expect(rows[0].isCurrent).toBe(true);
  });

  it('revokes other sessions but keeps current access jti', async () => {
    const userId = 'user-1';
    const currentSessionId = 'sess-current';
    const refreshToken = signRefresh(userId, currentSessionId);
    refreshRepo.findOne.mockResolvedValue({
      id: currentSessionId,
      userId,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });

    const result = await service.revokeOtherSessions(
      userId,
      refreshToken,
      'access-b',
    );

    expect(result.revokedCount).toBe(2);
    expect(redis.set).toHaveBeenCalledWith(
      'blacklist:access-a',
      '1',
      expect.any(Number),
    );
    expect(redis.set).toHaveBeenCalledWith(
      'blacklist:access-c',
      '1',
      expect.any(Number),
    );
    expect(redis.set).not.toHaveBeenCalledWith(
      'blacklist:access-b',
      '1',
      expect.any(Number),
    );
    expect(refreshRepo.update).toHaveBeenCalled();
  });

  it('rejects revoke-others when refresh token is invalid', async () => {
    await expect(
      service.revokeOtherSessions('user-1', 'not-a-jwt', 'access-b'),
    ).rejects.toBeInstanceOf(SessionManagementError);
  });
});

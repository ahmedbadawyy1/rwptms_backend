import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import * as jwt from 'jsonwebtoken';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { RefreshToken } from '../entities/refresh-token.entity';
import { RedisService } from './redis.service';
import type { UserRole } from '@rwptms/shared';

/** Access JWT lifetime (refresh token remains 7 days). */
const ACCESS_TTL_SEC = 2 * 24 * 60 * 60;
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60;
const BLACKLIST_PREFIX = 'blacklist:';
const USER_JTIS_KEY = (userId: string) => `user:${userId}:jtis`;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AccessPayload {
  sub: string;
  org: string;
  role: UserRole;
  /** Billing / tier plan slug from user-svc (e.g. starter, enterprise). Optional on legacy tokens. */
  orgPlan?: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface MfaPayload {
  sub: string;
  aud: 'mfa-challenge';
  jti: string;
  iat: number;
  exp: number;
}

export interface AuthSessionView {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export class SessionManagementError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class TokenService {
  private privateKey: string;
  private publicKey: string;

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepo: Repository<RefreshToken>,
  ) {
    const secretPath = this.config.get<string>('JWT_ACCESS_SECRET');
    const publicPath = this.config.get<string>('JWT_PUBLIC_KEY');
    const loadKey = (
      value: string | undefined,
      envPem: string | undefined,
    ): string => {
      if (!value) return envPem ?? '';
      if (value.includes('-----BEGIN')) return value;
      let filePath = value.startsWith('/') ? value : join(process.cwd(), value);
      if (!existsSync(filePath) && value.startsWith('/')) {
        const fallback = join(
          process.cwd(),
          'secrets',
          value.split('/').pop() ?? '',
        );
        if (existsSync(fallback)) filePath = fallback;
      }
      return existsSync(filePath)
        ? readFileSync(filePath, 'utf8')
        : (envPem ?? '');
    };
    this.privateKey = loadKey(
      secretPath,
      this.config.get<string>('JWT_PRIVATE_KEY'),
    );
    this.publicKey = loadKey(
      publicPath,
      this.config.get<string>('JWT_PUBLIC_KEY_PEM'),
    );
    if (!this.privateKey || !this.publicKey) {
      throw new Error(
        'JWT keys not loaded. Set JWT_ACCESS_SECRET and JWT_PUBLIC_KEY in .env to PEM file paths (e.g. secrets/jwt-access-private.pem). Run from project root (rwptms).',
      );
    }
  }

  async generateTokenPair(
    userId: string,
    orgId: string,
    role: UserRole,
    ipAddress?: string,
    userAgent?: string,
    orgPlan?: string | null,
  ): Promise<TokenPair> {
    const jti = uuidv4();
    const planClaim =
      orgPlan != null && String(orgPlan).trim() !== ''
        ? String(orgPlan).trim()
        : undefined;
    const accessToken = jwt.sign(
      {
        sub: userId,
        org: orgId,
        role,
        jti,
        ...(planClaim != null ? { orgPlan: planClaim } : {}),
      } as Omit<AccessPayload, 'iat' | 'exp'>,
      this.privateKey,
      { algorithm: 'RS256', expiresIn: ACCESS_TTL_SEC },
    );

    const refreshId = uuidv4();
    const refreshPayload = {
      sub: userId,
      org: orgId,
      role,
      jti: refreshId,
      type: 'refresh',
      ...(planClaim != null ? { orgPlan: planClaim } : {}),
    };
    const refreshToken = jwt.sign(refreshPayload, this.privateKey, {
      algorithm: 'RS256',
      expiresIn: REFRESH_TTL_SEC,
    });

    const tokenHash = await bcrypt.hash(refreshToken, 10);
    const expiresAt = new Date(Date.now() + REFRESH_TTL_SEC * 1000);
    await this.refreshTokenRepo.save({
      id: refreshId,
      userId,
      tokenHash,
      expiresAt,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
    });

    await this.redis.sadd(USER_JTIS_KEY(userId), jti);
    await this.redis.expire(USER_JTIS_KEY(userId), REFRESH_TTL_SEC);

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TTL_SEC,
    };
  }

  verifyAccessToken(token: string): AccessPayload {
    const decoded = jwt.verify(token, this.publicKey, {
      algorithms: ['RS256'],
    }) as AccessPayload;
    return decoded;
  }

  async blacklistJti(
    jti: string,
    ttlSeconds: number = ACCESS_TTL_SEC,
  ): Promise<void> {
    await this.redis.set(`${BLACKLIST_PREFIX}${jti}`, '1', ttlSeconds);
  }

  async rotateRefreshToken(
    oldRefreshToken: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<TokenPair | null> {
    let decoded: {
      sub: string;
      org: string;
      role: UserRole;
      jti: string;
      orgPlan?: string;
    };
    try {
      decoded = jwt.verify(oldRefreshToken, this.publicKey, {
        algorithms: ['RS256'],
      }) as {
        sub: string;
        org: string;
        role: UserRole;
        jti: string;
        orgPlan?: string;
      };
    } catch {
      return null;
    }

    const rt = await this.refreshTokenRepo.findOne({
      where: { id: decoded.jti },
    });
    if (!rt) {
      return null;
    }
    if (rt.revokedAt) {
      return null;
    }
    if (rt.expiresAt < new Date()) {
      return null;
    }

    const match = await bcrypt.compare(oldRefreshToken, rt.tokenHash);
    if (!match) {
      return null;
    }

    await this.refreshTokenRepo.update(
      { id: rt.id },
      { revokedAt: new Date() },
    );

    return this.generateTokenPair(
      decoded.sub,
      decoded.org,
      decoded.role,
      ipAddress,
      userAgent,
      decoded.orgPlan ?? null,
    );
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    const jtis = await this.redis.smembers(USER_JTIS_KEY(userId));
    for (const jti of jtis) {
      await this.blacklistJti(jti, ACCESS_TTL_SEC);
    }
    await this.redis.del(USER_JTIS_KEY(userId));
    await this.refreshTokenRepo.update({ userId }, { revokedAt: new Date() });
  }

  decodeRefreshSessionId(refreshToken: string): string | null {
    try {
      const decoded = jwt.verify(refreshToken, this.publicKey, {
        algorithms: ['RS256'],
      }) as { jti?: string };
      return decoded.jti ?? null;
    } catch {
      return null;
    }
  }

  async listActiveSessions(
    userId: string,
    currentSessionId?: string,
  ): Promise<AuthSessionView[]> {
    const now = new Date();
    const rows = await this.refreshTokenRepo.find({
      where: { userId, revokedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    return rows
      .filter((row) => row.expiresAt > now)
      .map((row) => ({
        id: row.id,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        isCurrent: currentSessionId ? row.id === currentSessionId : false,
      }));
  }

  /**
   * Revoke every login session except the caller's current refresh + access tokens.
   */
  async revokeOtherSessions(
    userId: string,
    currentRefreshToken: string,
    currentAccessJti: string,
  ): Promise<{ revokedCount: number }> {
    const currentSessionId = this.decodeRefreshSessionId(currentRefreshToken);
    if (!currentSessionId) {
      throw new SessionManagementError(
        'VALIDATION_ERROR',
        'refresh_token is invalid',
      );
    }

    const current = await this.refreshTokenRepo.findOne({
      where: { id: currentSessionId, userId, revokedAt: IsNull() },
    });
    if (!current || current.expiresAt < new Date()) {
      throw new SessionManagementError(
        'VALIDATION_ERROR',
        'Current session is invalid or expired',
      );
    }

    const jtis = await this.redis.smembers(USER_JTIS_KEY(userId));
    for (const jti of jtis) {
      if (jti !== currentAccessJti) {
        await this.blacklistJti(jti, ACCESS_TTL_SEC);
        await this.redis.srem(USER_JTIS_KEY(userId), jti);
      }
    }

    const result = await this.refreshTokenRepo.update(
      {
        userId,
        id: Not(currentSessionId),
        revokedAt: IsNull(),
      },
      { revokedAt: new Date() },
    );

    return { revokedCount: result.affected ?? 0 };
  }

  async revokeSessionById(
    userId: string,
    sessionId: string,
    currentSessionId?: string,
  ): Promise<{ revoked: boolean }> {
    if (currentSessionId && sessionId === currentSessionId) {
      throw new SessionManagementError(
        'VALIDATION_ERROR',
        'Cannot revoke the current session. Use logout instead.',
      );
    }

    const row = await this.refreshTokenRepo.findOne({
      where: { id: sessionId, userId, revokedAt: IsNull() },
    });
    if (!row || row.expiresAt < new Date()) {
      throw new SessionManagementError('NOT_FOUND', 'Session not found');
    }

    await this.refreshTokenRepo.update(
      { id: sessionId },
      { revokedAt: new Date() },
    );
    return { revoked: true };
  }

  async revokeRefreshTokenAndBlacklistAccess(
    refreshTokenString: string,
    accessJti: string,
  ): Promise<boolean> {
    let decoded: { jti: string };
    try {
      decoded = jwt.verify(refreshTokenString, this.publicKey, {
        algorithms: ['RS256'],
      }) as { jti: string };
    } catch {
      return false;
    }
    const rt = await this.refreshTokenRepo.findOne({
      where: { id: decoded.jti },
    });
    if (rt) {
      await this.refreshTokenRepo.update(
        { id: rt.id },
        { revokedAt: new Date() },
      );
    }
    await this.blacklistJti(accessJti, ACCESS_TTL_SEC);
    return true;
  }

  generateMfaToken(userId: string): string {
    const jti = uuidv4();
    return jwt.sign(
      { sub: userId, aud: 'mfa-challenge', jti },
      this.privateKey,
      { algorithm: 'RS256', expiresIn: 5 * 60 },
    );
  }

  verifyMfaToken(token: string): MfaPayload {
    return jwt.verify(token, this.publicKey, {
      algorithms: ['RS256'],
      audience: 'mfa-challenge',
    }) as MfaPayload;
  }
}

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as jwt from 'jsonwebtoken';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { PlatformRefreshToken } from '../entities';
import { PlatformOperatorRole } from '../entities/platform-operator.entity';

const ACCESS_TTL_SEC = 2 * 24 * 60 * 60;
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

export interface PlatformTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface PlatformAccessPayload {
  sub: string;
  aud: 'platform';
  role: PlatformOperatorRole;
  jti: string;
  iat: number;
  exp: number;
}

@Injectable()
export class PlatformTokenService {
  private privateKey: string;
  private publicKey: string;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(PlatformRefreshToken)
    private readonly refreshTokenRepo: Repository<PlatformRefreshToken>,
  ) {
    const loadKey = (value: string | undefined, envPem: string | undefined): string => {
      if (!value) return envPem ?? '';
      if (value.includes('-----BEGIN')) return value;
      let filePath = value.startsWith('/') ? value : join(process.cwd(), value);
      if (!existsSync(filePath) && value.startsWith('/')) {
        const fallback = join(process.cwd(), 'secrets', value.split('/').pop() ?? '');
        if (existsSync(fallback)) filePath = fallback;
      }
      return existsSync(filePath) ? readFileSync(filePath, 'utf8') : (envPem ?? '');
    };

    this.privateKey = loadKey(
      config.get<string>('JWT_ACCESS_SECRET'),
      config.get<string>('JWT_PRIVATE_KEY'),
    );
    this.publicKey = loadKey(
      config.get<string>('JWT_PUBLIC_KEY'),
      config.get<string>('JWT_PUBLIC_KEY_PEM'),
    );

    if (!this.privateKey || !this.publicKey) {
      throw new Error(
        'JWT keys not loaded. Set JWT_ACCESS_SECRET and JWT_PUBLIC_KEY in .env.',
      );
    }
  }

  async generateTokenPair(
    operatorId: string,
    role: PlatformOperatorRole,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<PlatformTokenPair> {
    const jti = uuidv4();

    const accessToken = jwt.sign(
      { sub: operatorId, aud: 'platform', role, jti } as Omit<PlatformAccessPayload, 'iat' | 'exp'>,
      this.privateKey,
      { algorithm: 'RS256', expiresIn: ACCESS_TTL_SEC },
    );

    const refreshId = uuidv4();
    const refreshToken = jwt.sign(
      { sub: operatorId, aud: 'platform', role, jti: refreshId, type: 'refresh' },
      this.privateKey,
      { algorithm: 'RS256', expiresIn: REFRESH_TTL_SEC },
    );

    const tokenHash = await bcrypt.hash(refreshToken, 10);
    const expiresAt = new Date(Date.now() + REFRESH_TTL_SEC * 1000);
    await this.refreshTokenRepo.save({
      id: refreshId,
      operatorId,
      tokenHash,
      expiresAt,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
    });

    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SEC };
  }

  verifyToken(token: string): PlatformAccessPayload {
    const payload = jwt.verify(token, this.publicKey, {
      algorithms: ['RS256'],
    }) as PlatformAccessPayload;

    if (payload.aud !== 'platform') {
      throw new Error('Invalid token audience');
    }
    return payload;
  }

  async refreshTokens(
    refreshToken: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<PlatformTokenPair> {
    let payload: PlatformAccessPayload;
    try {
      payload = jwt.verify(refreshToken, this.publicKey, {
        algorithms: ['RS256'],
      }) as PlatformAccessPayload;
    } catch {
      throw new Error('Invalid or expired refresh token');
    }

    if (payload.aud !== 'platform') throw new Error('Invalid token audience');

    const stored = await this.refreshTokenRepo.findOne({ where: { id: payload.jti } });
    if (!stored || stored.revokedAt) throw new Error('Refresh token revoked or not found');
    if (stored.expiresAt < new Date()) throw new Error('Refresh token expired');

    const isValid = await bcrypt.compare(refreshToken, stored.tokenHash);
    if (!isValid) throw new Error('Refresh token hash mismatch');

    // Revoke old token
    await this.refreshTokenRepo.update({ id: stored.id }, { revokedAt: new Date() });

    return this.generateTokenPair(
      stored.operatorId,
      payload.role,
      ipAddress,
      userAgent,
    );
  }

  async revokeAllForOperator(operatorId: string): Promise<void> {
    await this.refreshTokenRepo.update(
      { operatorId },
      { revokedAt: new Date() },
    );
  }
}

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import {
  getRequiredConfig,
  type IJwtPayload,
  type IAuthUser,
} from '@rwptms/shared';
import Redis from 'ioredis';

function loadPublicKey(value: string | undefined): string {
  if (!value) return '';
  if (value.includes('-----BEGIN')) return value;
  const path = value.startsWith('/') ? value : join(process.cwd(), value);
  let filePath = path;
  if (!existsSync(filePath) && value.startsWith('/')) {
    const fallback = join(
      process.cwd(),
      'secrets',
      value.split('/').pop() ?? '',
    );
    if (existsSync(fallback)) filePath = fallback;
  }
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : value;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(private readonly configService: ConfigService) {
    const publicKey = loadPublicKey(
      configService.get<string>('JWT_PUBLIC_KEY'),
    );
    if (!publicKey || !publicKey.includes('-----BEGIN')) {
      throw new Error(
        'JWT_PUBLIC_KEY must be a PEM string or path to a .pem file (e.g. secrets/jwt-access-public.pem). Run from project root.',
      );
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: publicKey,
      algorithms: ['RS256'],
    });
  }

  private redisClient: Redis | null = null;

  private getRedis(): Redis {
    if (!this.redisClient) {
      const url = getRequiredConfig(this.configService, 'REDIS_URL', {
        productionOnly: true,
        fallback: 'redis://localhost:6379',
      });
      this.redisClient = new Redis(url);
    }
    return this.redisClient;
  }

  async validate(payload: IJwtPayload & { aud?: string }): Promise<IAuthUser> {
    if (payload.aud === 'platform') {
      throw new UnauthorizedException('Platform tokens are not valid on customer routes');
    }
    if (!payload.aud || payload.aud !== 'workspace') {
      throw new UnauthorizedException('Workspace token required');
    }

    const key = `blacklist:${payload.jti}`;
    try {
      const blacklisted = await this.getRedis().get(key);
      if (blacklisted) {
        throw new UnauthorizedException('TOKEN_REVOKED');
      }
    } catch {
      // If Redis is down, don't block all traffic in dev.
    }
    return {
      userId: payload.sub,
      orgId: payload.org,
      role: payload.role,
      jti: payload.jti,
      authType: payload.authType ?? 'jwt',
      scopes: payload.scopes,
    };
  }
}

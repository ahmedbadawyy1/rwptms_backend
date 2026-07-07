import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import {
  type IPlatformJwtPayload,
  type IPlatformRequestUser,
} from '@rwptms/shared';

function loadPublicKey(value: string | undefined): string {
  if (!value) return '';
  if (value.includes('-----BEGIN')) return value;
  const path = value.startsWith('/') ? value : join(process.cwd(), value);
  let filePath = path;
  if (!existsSync(filePath) && value.startsWith('/')) {
    const fallback = join(process.cwd(), 'secrets', value.split('/').pop() ?? '');
    if (existsSync(fallback)) filePath = fallback;
  }
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : value;
}

@Injectable()
export class PlatformJwtStrategy extends PassportStrategy(Strategy, 'platform-jwt') {
  constructor(private readonly configService: ConfigService) {
    const publicKey = loadPublicKey(configService.get<string>('JWT_PUBLIC_KEY'));
    if (!publicKey || !publicKey.includes('-----BEGIN')) {
      throw new Error(
        'JWT_PUBLIC_KEY must be a PEM string or path to a .pem file.',
      );
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: publicKey,
      algorithms: ['RS256'],
    });
  }

  validate(payload: IPlatformJwtPayload): IPlatformRequestUser {
    if (payload.aud !== 'platform') {
      throw new UnauthorizedException('Token audience mismatch — not a platform token');
    }
    return {
      operatorId: payload.sub,
      role: payload.role,
      jti: payload.jti,
    };
  }
}

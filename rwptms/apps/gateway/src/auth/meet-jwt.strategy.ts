import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

export interface IMeetAuthUser {
  taskioIdentityId: string;
  jti?: string;
}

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
export class MeetJwtStrategy extends PassportStrategy(Strategy, 'meet-jwt') {
  constructor(configService: ConfigService) {
    const publicKey = loadPublicKey(
      configService.get<string>('JWT_PUBLIC_KEY'),
    );
    if (!publicKey || !publicKey.includes('-----BEGIN')) {
      throw new Error('JWT_PUBLIC_KEY must be configured for Meet JWT');
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: publicKey,
      algorithms: ['RS256'],
    });
  }

  validate(payload: { sub?: string; aud?: string; jti?: string }): IMeetAuthUser {
    if (payload.aud !== 'meet' || !payload.sub) {
      throw new UnauthorizedException('Meet session token required');
    }
    return {
      taskioIdentityId: payload.sub,
      jti: payload.jti,
    };
  }
}

import { generateKeyPairSync } from 'crypto';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  const { publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  let strategy: JwtStrategy;

  beforeEach(() => {
    strategy = new JwtStrategy({
      get: (key: string) => (key === 'JWT_PUBLIC_KEY' ? publicKey : undefined),
    } as ConfigService);
  });

  it('rejects platform tokens on customer routes', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        org: 'org-1',
        role: 'platform_admin',
        aud: 'platform',
        jti: 'jti-1',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects tokens without workspace aud', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        org: 'org-1',
        role: 'member',
        jti: 'jti-1',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('accepts workspace aud and maps auth user', async () => {
    const user = await strategy.validate({
      sub: 'user-1',
      org: 'org-1',
      role: 'org_admin',
      aud: 'workspace',
      jti: 'jti-1',
    });
    expect(user).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'org_admin',
      jti: 'jti-1',
    });
  });
});

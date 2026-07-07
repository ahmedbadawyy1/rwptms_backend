import { generateKeyPairSync } from 'crypto';
import { sign } from 'jsonwebtoken';
import { extractWorkspaceJwtClaims, loadJwtPublicKey } from './workspace-jwt.util';

describe('extractWorkspaceJwtClaims', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  function token(claims: Record<string, unknown>, expiresIn = '1h'): string {
    return sign(claims, privateKey, { algorithm: 'RS256', expiresIn });
  }

  it('extracts orgId and orgPlan from valid workspace token', () => {
    const jwt = token({
      sub: 'user-1',
      org: 'org-1',
      role: 'org_admin',
      aud: 'workspace',
      orgPlan: 'team',
      jti: 'jti-1',
    });
    const claims = extractWorkspaceJwtClaims(`Bearer ${jwt}`, publicKey);
    expect(claims).toEqual({
      orgId: 'org-1',
      orgPlan: 'team',
      userId: 'user-1',
      jti: 'jti-1',
    });
  });

  it('rejects platform aud', () => {
    const jwt = token({ sub: 'u', org: 'o', role: 'platform_admin', aud: 'platform' });
    expect(extractWorkspaceJwtClaims(`Bearer ${jwt}`, publicKey)).toBeNull();
  });

  it('defaults orgPlan to free', () => {
    const jwt = token({ sub: 'u', org: 'o', role: 'member', aud: 'workspace' });
    const claims = extractWorkspaceJwtClaims(`Bearer ${jwt}`, publicKey);
    expect(claims?.orgPlan).toBe('free');
  });

  it('loadJwtPublicKey returns inline PEM', () => {
    expect(loadJwtPublicKey(publicKey)).toContain('BEGIN PUBLIC KEY');
  });
});

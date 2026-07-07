import { verify, type JwtPayload } from 'jsonwebtoken';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

export interface WorkspaceJwtClaims {
  orgId: string;
  orgPlan: string;
  userId: string;
  jti?: string;
}

export function loadJwtPublicKey(value: string | undefined): string {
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

/** Verify workspace JWT from Authorization header (runs before Passport guards). */
export function extractWorkspaceJwtClaims(
  authHeader: string | undefined,
  publicKeyPem: string,
): WorkspaceJwtClaims | null {
  if (!authHeader?.startsWith('Bearer ') || !publicKeyPem.includes('-----BEGIN')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const decoded = verify(token, publicKeyPem, {
      algorithms: ['RS256'],
    }) as JwtPayload & {
      org?: string;
      orgPlan?: string;
      aud?: string;
      sub?: string;
      jti?: string;
    };
    if (decoded.aud !== 'workspace' || !decoded.org || !decoded.sub) {
      return null;
    }
    return {
      orgId: decoded.org,
      orgPlan: decoded.orgPlan?.trim() || 'free',
      userId: decoded.sub,
      jti: decoded.jti,
    };
  } catch {
    return null;
  }
}

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import * as jwt from 'jsonwebtoken';
import { createPublicKey } from 'crypto';

export type MeetOidcProvider = 'GOOGLE' | 'MICROSOFT';

export interface VerifiedOidcIdentity {
  provider: MeetOidcProvider;
  providerSubject: string;
  email?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
}

type JwkKey = { kid: string; kty: string; n: string; e: string; use?: string };

@Injectable()
export class MeetOidcService {
  private jwksCache = new Map<string, { keys: JwkKey[]; fetchedAt: number }>();

  constructor(private readonly config: ConfigService) {}

  async verify(provider: MeetOidcProvider, idToken: string): Promise<VerifiedOidcIdentity> {
    const token = idToken?.trim();
    if (!token) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'idToken is required',
      });
    }
    if (provider === 'GOOGLE') {
      return this.verifyGoogle(token);
    }
    return this.verifyMicrosoft(token);
  }

  private async verifyGoogle(idToken: string): Promise<VerifiedOidcIdentity> {
    const clientId = this.config.get<string>('MEET_GOOGLE_CLIENT_ID')?.trim();
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!res.ok) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Google sign-in token is invalid or expired',
      });
    }
    const data = (await res.json()) as Record<string, string>;
    if (clientId && data.aud !== clientId) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Google token audience mismatch',
      });
    }
    if (!data.sub) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Google token missing subject',
      });
    }
    return {
      provider: 'GOOGLE',
      providerSubject: data.sub,
      email: data.email ?? null,
      displayName: data.name ?? null,
      avatarUrl: data.picture ?? null,
    };
  }

  private async verifyMicrosoft(idToken: string): Promise<VerifiedOidcIdentity> {
    const clientId = this.config.get<string>('MEET_MICROSOFT_CLIENT_ID')?.trim();
    const decoded = jwt.decode(idToken, { complete: true }) as {
      header: { kid?: string; alg?: string };
      payload: { iss?: string; aud?: string | string[]; sub?: string };
    } | null;
    if (!decoded?.header?.kid || !decoded.payload?.iss) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Microsoft sign-in token is malformed',
      });
    }
    const iss = decoded.payload.iss;
    const jwksUrl = iss.includes('login.microsoftonline.com')
      ? `${iss.replace(/\/$/, '')}/discovery/v2.0/keys`
      : 'https://login.microsoftonline.com/common/discovery/v2.0/keys';
    const key = await this.resolveJwk(jwksUrl, decoded.header.kid);
    const publicKey = createPublicKey({ key, format: 'jwk' });
    const verified = jwt.verify(idToken, publicKey, {
      algorithms: ['RS256'],
      issuer: iss,
      ...(clientId ? { audience: clientId } : {}),
    }) as jwt.JwtPayload & {
      sub?: string;
      email?: string;
      preferred_username?: string;
      name?: string;
    };
    if (!verified.sub) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Microsoft token missing subject',
      });
    }
    const upn = (verified as { upn?: string }).upn;
    const email =
      verified.email || verified.preferred_username || upn || null;
    return {
      provider: 'MICROSOFT',
      providerSubject: verified.sub,
      email: email ?? null,
      displayName: typeof verified.name === 'string' ? verified.name : null,
      avatarUrl: null,
    };
  }

  private async resolveJwk(jwksUrl: string, kid: string): Promise<JwkKey> {
    const cached = this.jwksCache.get(jwksUrl);
    const now = Date.now();
    let keys: JwkKey[] = cached?.keys ?? [];
    if (!cached || now - cached.fetchedAt > 60 * 60_000) {
      const res = await fetch(jwksUrl);
      if (!res.ok) {
        throw new RpcException({
          code: 'INVALID_ID_TOKEN',
          message: 'Unable to verify Microsoft sign-in token',
        });
      }
      const body = (await res.json()) as { keys?: JwkKey[] };
      keys = body.keys ?? [];
      this.jwksCache.set(jwksUrl, { keys, fetchedAt: now });
    }
    const match = keys.find((k) => k.kid === kid && k.kty === 'RSA');
    if (!match) {
      throw new RpcException({
        code: 'INVALID_ID_TOKEN',
        message: 'Microsoft signing key not found',
      });
    }
    return match;
  }
}

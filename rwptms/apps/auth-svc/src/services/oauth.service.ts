import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { OAuthClient } from '../entities/oauth-client.entity';
import { OAuthAuthorizationCode } from '../entities/oauth-authorization-code.entity';
import { TokenService } from './token.service';
import type { UserRole } from '@rwptms/shared';

@Injectable()
export class OAuthService {
  constructor(
    @InjectRepository(OAuthClient)
    private readonly clientRepo: Repository<OAuthClient>,
    @InjectRepository(OAuthAuthorizationCode)
    private readonly codeRepo: Repository<OAuthAuthorizationCode>,
    private readonly tokenService: TokenService,
  ) {}

  async registerClient(payload: {
    orgId: string;
    name: string;
    redirectUris: string[];
    scopes?: string[];
  }) {
    const clientId = `cli_${randomBytes(12).toString('hex')}`;
    const clientSecret = `cs_${randomBytes(24).toString('hex')}`;
    const clientSecretHash = createHash('sha256').update(clientSecret).digest('hex');
    const row = await this.clientRepo.save(
      this.clientRepo.create({
        orgId: payload.orgId,
        name: payload.name,
        clientId,
        clientSecretHash,
        redirectUris: payload.redirectUris,
        scopes: payload.scopes ?? ['tasks:read', 'tasks:write'],
      }),
    );
    return {
      id: row.id,
      clientId,
      clientSecret,
      redirectUris: row.redirectUris,
      scopes: row.scopes,
    };
  }

  async authorize(payload: {
    clientId: string;
    userId: string;
    orgId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod?: string;
    scopes?: string[];
  }) {
    const client = await this.clientRepo.findOne({
      where: { clientId: payload.clientId, orgId: payload.orgId },
    });
    if (!client) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'OAuth client not found' });
    }
    if (!client.redirectUris.includes(payload.redirectUri)) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'Invalid redirect_uri' });
    }
    const code = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.codeRepo.save(
      this.codeRepo.create({
        code,
        clientId: client.clientId,
        userId: payload.userId,
        orgId: payload.orgId,
        codeChallenge: payload.codeChallenge,
        codeChallengeMethod: payload.codeChallengeMethod ?? 'S256',
        scopes: payload.scopes ?? client.scopes,
        redirectUri: payload.redirectUri,
        expiresAt,
      }),
    );
    return { code, expiresAt, redirectUri: payload.redirectUri };
  }

  async exchangeToken(payload: {
    grantType: 'authorization_code';
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }) {
    const row = await this.codeRepo.findOne({ where: { code: payload.code } });
    if (!row || row.usedAt) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid authorization code' });
    }
    if (row.expiresAt < new Date()) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Authorization code expired' });
    }
    if (row.clientId !== payload.clientId || row.redirectUri !== payload.redirectUri) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'Code/client mismatch' });
    }
    const expected = createHash('sha256').update(payload.codeVerifier).digest('base64url');
    const valid =
      row.codeChallengeMethod === 'S256'
        ? this.safeEqual(expected, row.codeChallenge)
        : this.safeEqual(payload.codeVerifier, row.codeChallenge);
    if (!valid) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'Invalid code_verifier' });
    }
    row.usedAt = new Date();
    await this.codeRepo.save(row);
    return this.tokenService.generateTokenPair(
      row.userId,
      row.orgId,
      'employee' as UserRole,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { scopes: row.scopes ?? [], authType: 'oauth' },
    );
  }

  private safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }
}

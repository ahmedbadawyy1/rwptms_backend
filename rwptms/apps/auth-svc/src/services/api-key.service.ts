import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { OrgApiKey } from '../entities/org-api-key.entity';

@Injectable()
export class ApiKeyService {
  constructor(
    @InjectRepository(OrgApiKey)
    private readonly keyRepo: Repository<OrgApiKey>,
  ) {}

  async createKey(payload: {
    orgId: string;
    name: string;
    scopes: string[];
    expiresAt?: string | null;
    createdBy?: string | null;
  }) {
    const raw = `tk_live_${randomBytes(24).toString('hex')}`;
    const keyPrefix = raw.slice(0, 16);
    const secretHash = createHash('sha256').update(raw).digest('hex');
    const row = await this.keyRepo.save(
      this.keyRepo.create({
        orgId: payload.orgId,
        name: payload.name,
        keyPrefix,
        secretHash,
        scopes: payload.scopes,
        expiresAt: payload.expiresAt ? new Date(payload.expiresAt) : null,
        createdBy: payload.createdBy ?? null,
      }),
    );
    return {
      id: row.id,
      name: row.name,
      keyPrefix: row.keyPrefix,
      scopes: row.scopes,
      expiresAt: row.expiresAt,
      secret: raw,
    };
  }

  async validateKey(token: string) {
    if (!token?.startsWith('tk_live_')) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid API key' });
    }
    const hash = createHash('sha256').update(token).digest('hex');
    const prefix = token.slice(0, 16);
    const row = await this.keyRepo.findOne({
      where: { secretHash: hash, keyPrefix: prefix, revokedAt: IsNull() },
    });
    if (!row) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid API key' });
    }
    if (row.expiresAt && row.expiresAt < new Date()) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'API key expired' });
    }
    row.lastUsedAt = new Date();
    await this.keyRepo.save(row);
    return {
      keyId: row.id,
      orgId: row.orgId,
      scopes: row.scopes,
      authType: 'api_key' as const,
    };
  }

  async listKeys(orgId: string) {
    const rows = await this.keyRepo.find({
      where: { orgId, revokedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      keyPrefix: r.keyPrefix,
      scopes: r.scopes,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      createdAt: r.createdAt,
    }));
  }

  async revokeKey(orgId: string, keyId: string) {
    const row = await this.keyRepo.findOne({ where: { id: keyId, orgId } });
    if (!row) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'API key not found' });
    }
    row.revokedAt = new Date();
    await this.keyRepo.save(row);
    return { revoked: true, id: keyId };
  }

  constantTimeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }
}

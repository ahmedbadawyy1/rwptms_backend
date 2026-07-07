import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { ApiKeyService } from './api-key.service';
import { OrgApiKey } from '../entities/org-api-key.entity';
import { createHash } from 'crypto';

describe('ApiKeyService', () => {
  let service: ApiKeyService;
  const keyRepo = {
    save: jest.fn(async (row) => ({ id: 'key-1', ...row })),
    create: jest.fn((v) => v),
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiKeyService,
        { provide: getRepositoryToken(OrgApiKey), useValue: keyRepo },
      ],
    }).compile();
    service = module.get(ApiKeyService);
  });

  it('rejects expired API keys', async () => {
    const raw = 'tk_live_' + 'a'.repeat(48);
    const hash = createHash('sha256').update(raw).digest('hex');
    keyRepo.findOne.mockResolvedValue({
      id: 'key-1',
      orgId: 'org-1',
      scopes: ['tasks:read'],
      expiresAt: new Date(Date.now() - 1000),
      revokedAt: null,
      keyPrefix: raw.slice(0, 16),
      secretHash: hash,
    });
    await expect(service.validateKey(raw)).rejects.toBeInstanceOf(RpcException);
  });
});

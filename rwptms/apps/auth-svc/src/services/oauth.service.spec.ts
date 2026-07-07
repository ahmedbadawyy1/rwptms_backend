import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { OAuthService } from './oauth.service';
import { OAuthClient } from '../entities/oauth-client.entity';
import { OAuthAuthorizationCode } from '../entities/oauth-authorization-code.entity';
import { TokenService } from './token.service';
import { createHash } from 'crypto';

describe('OAuthService', () => {
  let service: OAuthService;
  const codeRepo = {
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn((v) => v),
  };
  const clientRepo = {
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn((v) => v),
  };
  const tokenService = {
    generateTokenPair: jest.fn().mockResolvedValue({
      accessToken: 'at',
      refreshToken: 'rt',
      expiresIn: 172800,
      scope: 'tasks:read tasks:write',
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OAuthService,
        { provide: getRepositoryToken(OAuthClient), useValue: clientRepo },
        { provide: getRepositoryToken(OAuthAuthorizationCode), useValue: codeRepo },
        { provide: TokenService, useValue: tokenService },
      ],
    }).compile();
    service = module.get(OAuthService);
  });

  it('rejects invalid code_verifier', async () => {
    const verifier = 'correct-verifier-1234567890';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    codeRepo.findOne.mockResolvedValue({
      code: 'authcode',
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      clientId: 'cli_test',
      redirectUri: 'https://app.example/cb',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      userId: 'user-1',
      orgId: 'org-1',
    });
    await expect(
      service.exchangeToken({
        grantType: 'authorization_code',
        code: 'authcode',
        clientId: 'cli_test',
        redirectUri: 'https://app.example/cb',
        codeVerifier: 'wrong-verifier',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('issues workspace tokens when PKCE verifier matches', async () => {
    const verifier = 'correct-verifier-1234567890';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    codeRepo.findOne.mockResolvedValue({
      code: 'authcode',
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      clientId: 'cli_test',
      redirectUri: 'https://app.example/cb',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      userId: 'user-1',
      orgId: 'org-1',
      scopes: ['tasks:read', 'tasks:write'],
    });
    codeRepo.save.mockResolvedValue({});

    const result = await service.exchangeToken({
      grantType: 'authorization_code',
      code: 'authcode',
      clientId: 'cli_test',
      redirectUri: 'https://app.example/cb',
      codeVerifier: verifier,
    });

    expect(result.accessToken).toBe('at');
    expect(result.scope).toBe('tasks:read tasks:write');
    expect(tokenService.generateTokenPair).toHaveBeenCalledWith(
      'user-1',
      'org-1',
      'employee',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { scopes: ['tasks:read', 'tasks:write'], authType: 'oauth' },
    );
  });
});

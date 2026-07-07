import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { of, throwError } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { EnterpriseAuthService } from './enterprise-auth.service';
import { IdpConnection } from '../entities/idp-connection.entity';
import { ScimToken } from '../entities/scim-token.entity';
import { TokenService } from './token.service';
import { EnterpriseSecretService } from './enterprise-secret.service';

describe('EnterpriseAuthService', () => {
  let service: EnterpriseAuthService;
  let idpRepo: { findOne: jest.Mock };
  const userClient = { send: jest.fn() };
  const tokenService = {
    generateTokenPair: jest.fn().mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    idpRepo = { findOne: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EnterpriseAuthService,
        { provide: getRepositoryToken(IdpConnection), useValue: idpRepo },
        { provide: getRepositoryToken(ScimToken), useValue: { findOne: jest.fn(), save: jest.fn(), create: jest.fn() } },
        { provide: 'USER_SERVICE', useValue: userClient },
        { provide: TokenService, useValue: tokenService },
        {
          provide: EnterpriseSecretService,
          useValue: { encrypt: jest.fn(), decrypt: jest.fn().mockReturnValue('secret') },
        },
      ],
    }).compile();
    service = moduleRef.get(EnterpriseAuthService);
  });

  it('JIT provisions SSO user when membership is missing', async () => {
    idpRepo.findOne.mockResolvedValue({
      orgId: 'org-1',
      protocol: 'oidc',
      enabled: true,
      issuerUrl: 'https://idp.example.com',
      clientId: 'client',
      clientSecretEnc: 'enc',
      groupMapping: { Admins: 'org_admin' },
    } as IdpConnection);

    jest.spyOn(service as never, 'exchangeOidcAndGetIdentity').mockResolvedValue({
      email: 'sso@example.com',
      groups: ['Admins'],
    });

    userClient.send.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.USER.RESOLVE_MEMBER_BY_EMAIL) {
        return throwError(() => new Error('not found'));
      }
      if (pattern === NATS_PATTERNS.USER.PROVISION_SSO_USER) {
        return of({
          userId: 'user-1',
          authUserId: 'auth-1',
          email: 'sso@example.com',
          role: 'employee',
          provisioned: true,
        });
      }
      return of(null);
    });

    await service.handleSsoCallback({
      code: 'code',
      state: 'state',
      orgId: 'org-1',
    });

    expect(userClient.send).toHaveBeenCalledWith(
      NATS_PATTERNS.USER.PROVISION_SSO_USER,
      expect.objectContaining({
        orgId: 'org-1',
        email: 'sso@example.com',
        role: 'org_admin',
      }),
    );
    expect(tokenService.generateTokenPair).toHaveBeenCalledWith(
      'user-1',
      'org-1',
      'org_admin',
    );
  });

  it('maps SAML groups to workspace role on ACS', async () => {
    idpRepo.findOne.mockResolvedValue({
      orgId: 'org-1',
      protocol: 'saml',
      enabled: true,
      issuerUrl: 'https://idp.example.com/sso',
      certificate: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
      entityId: 'taskio',
      groupMapping: { Engineering: 'manager' },
    } as IdpConnection);

    jest.spyOn(service as unknown as { buildSamlClient: () => unknown }, 'buildSamlClient').mockReturnValue({
      validatePostResponseAsync: jest.fn().mockResolvedValue({
        profile: {
          email: 'eng@example.com',
          memberOf: ['Engineering'],
          givenName: 'Eng',
          surname: 'User',
        },
      }),
    });

    userClient.send.mockImplementation((pattern: string) => {
      if (pattern === NATS_PATTERNS.USER.RESOLVE_MEMBER_BY_EMAIL) {
        return of({
          userId: 'user-2',
          role: 'employee',
        });
      }
      return of(null);
    });

    await service.handleSamlAcs({
      orgId: 'org-1',
      samlResponse: '<samlp:Response />',
    });

    expect(tokenService.generateTokenPair).toHaveBeenCalledWith(
      'user-2',
      'org-1',
      'manager',
    );
  });
});

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  AuthUser,
  RefreshToken,
  MfaSecret,
  PasswordResetToken,
  InvitationToken,
} from './entities';
import { IdpConnection } from './entities/idp-connection.entity';
import { ScimToken } from './entities/scim-token.entity';
import { ScimGroup } from './entities/scim-group.entity';
import { AuthSvcController } from './auth-svc.controller';
import { PasswordService } from './services/password.service';
import { RedisService } from './services/redis.service';
import { TokenService } from './services/token.service';
import { MfaService } from './services/mfa.service';
import { MailService } from './services/mail.service';
import { EnterpriseAuthService } from './services/enterprise-auth.service';
import { ApiKeyService } from './services/api-key.service';
import { OAuthService } from './services/oauth.service';
import { OrgApiKey } from './entities/org-api-key.entity';
import { OAuthClient } from './entities/oauth-client.entity';
import { OAuthAuthorizationCode } from './entities/oauth-authorization-code.entity';
import { EnterpriseSecretService } from './services/enterprise-secret.service';
import { MeetOidcService } from './services/meet-oidc.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('AUTH_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5433/rwptms_auth',
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      AuthUser,
      RefreshToken,
      MfaSecret,
      PasswordResetToken,
      InvitationToken,
      IdpConnection,
      ScimToken,
      ScimGroup,
      OrgApiKey,
      OAuthClient,
      OAuthAuthorizationCode,
    ]),
  ],
  controllers: [AuthSvcController],
  providers: [
    PasswordService,
    RedisService,
    TokenService,
    MfaService,
    MailService,
    EnterpriseAuthService,
    EnterpriseSecretService,
    ApiKeyService,
    OAuthService,
    MeetOidcService,
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'USER_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'BILLING_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class AuthSvcModule {}

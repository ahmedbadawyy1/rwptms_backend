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
import { AuthSvcController } from './auth-svc.controller';
import { PasswordService } from './services/password.service';
import { RedisService } from './services/redis.service';
import { TokenService } from './services/token.service';
import { MfaService } from './services/mfa.service';
import { MailService } from './services/mail.service';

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
    ]),
  ],
  controllers: [AuthSvcController],
  providers: [
    PasswordService,
    RedisService,
    TokenService,
    MfaService,
    MailService,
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
  ],
})
export class AuthSvcModule {}

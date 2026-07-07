import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  PlatformOperator,
  PlatformRefreshToken,
  PlatformAuditEvent,
} from './entities';
import { PlatformSvcController } from './platform-svc.controller';
import { PlatformAuthService } from './services/platform-auth.service';
import { PlatformTokenService } from './services/platform-token.service';
import { PlatformAuditService } from './services/platform-audit.service';
import { PlatformProvisionService } from './services/platform-provision.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('PLATFORM_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5456/rwptms_platform',
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      PlatformOperator,
      PlatformRefreshToken,
      PlatformAuditEvent,
    ]),
  ],
  controllers: [PlatformSvcController],
  providers: [
    PlatformAuthService,
    PlatformTokenService,
    PlatformAuditService,
    PlatformProvisionService,
    {
      provide: 'USER_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'AUTH_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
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
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class PlatformSvcModule {}

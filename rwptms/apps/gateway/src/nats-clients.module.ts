import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';

const NATS_SERVICES = [
  'AUTH_SERVICE',
  'USER_SERVICE',
  'PROJECT_SERVICE',
  'TASK_SERVICE',
  'TIME_SERVICE',
  'AGENT_SERVICE',
  'SCREENSHOT_SERVICE',
  'REPORT_SERVICE',
  'NOTIF_SERVICE',
  'ADMIN_SERVICE',
  'COMM_SERVICE',
] as const;

@Module({
  imports: [ConfigModule],
  providers: [
    ...NATS_SERVICES.map((token) => ({
      provide: token,
      useFactory: (config: ConfigService) => {
        return ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        });
      },
      inject: [ConfigService],
    })),
  ],
  exports: [...NATS_SERVICES],
})
export class NatsClientsModule {}

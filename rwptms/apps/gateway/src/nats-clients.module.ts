import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { getRequiredConfig } from '@rwptms/shared';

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
  'NOTION_SERVICE',
  'MEETING_SERVICE',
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
              getRequiredConfig(config, 'NATS_URL', {
                productionOnly: true,
                fallback: 'nats://localhost:4222',
              }),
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

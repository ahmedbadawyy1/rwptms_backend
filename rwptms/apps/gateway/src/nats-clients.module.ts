import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  CircuitBreakerRegistry,
  getDefaultNatsRpcTimeoutMs,
  getRequiredConfig,
  wrapResilientNatsClient,
} from '@rwptms/shared';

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
  'BILLING_SERVICE',
  'PLATFORM_SERVICE',
  'SUPPORT_SERVICE',
  'COMPLIANCE_SERVICE',
] as const;

export const NATS_CIRCUIT_BREAKER_REGISTRY = 'NATS_CIRCUIT_BREAKER_REGISTRY';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: NATS_CIRCUIT_BREAKER_REGISTRY,
      useValue: new CircuitBreakerRegistry(),
    },
    ...NATS_SERVICES.map((token) => ({
      provide: token,
      useFactory: (
        config: ConfigService,
        registry: CircuitBreakerRegistry,
      ): ClientProxy => {
        const inner = ClientProxyFactory.create({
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
        return wrapResilientNatsClient(inner, {
          serviceKey: token,
          timeoutMs: getDefaultNatsRpcTimeoutMs(
            config.get<string>('NATS_RPC_TIMEOUT_MS'),
          ),
          registry,
        });
      },
      inject: [ConfigService, NATS_CIRCUIT_BREAKER_REGISTRY],
    })),
  ],
  exports: [...NATS_SERVICES, NATS_CIRCUIT_BREAKER_REGISTRY],
})
export class NatsClientsModule {}

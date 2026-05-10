import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { getRequiredConfig } from '@rwptms/shared';
import Redis from 'ioredis';
import { WsGatewayController } from './ws-gateway.controller';
import { WsGatewayService } from './ws-gateway.service';
import { UserSocketRegistryService } from './user-socket-registry.service';
import { JwtValidationCacheService } from './jwt-validation-cache.service';
import { WsMetricsService } from './metrics.service';
import { MetricsController } from './metrics.controller';
import { EventsGateway } from './events.gateway';
import { EventsController } from './events.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [WsGatewayController, EventsController, MetricsController],
  providers: [
    WsGatewayService,
    UserSocketRegistryService,
    JwtValidationCacheService,
    WsMetricsService,
    EventsGateway,
    {
      provide: 'REDIS',
      useFactory: (config: ConfigService) => {
        const url = getRequiredConfig(config, 'REDIS_URL', {
          productionOnly: true,
          fallback: 'redis://localhost:6379',
        });
        return new Redis(url);
      },
      inject: [ConfigService],
    },
    {
      provide: 'AUTH_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              getRequiredConfig(config, 'NATS_URL', {
                productionOnly: true,
                fallback: 'nats://localhost:4222',
              }),
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'COMM_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              getRequiredConfig(config, 'NATS_URL', {
                productionOnly: true,
                fallback: 'nats://localhost:4222',
              }),
            ],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class WsGatewayModule {}

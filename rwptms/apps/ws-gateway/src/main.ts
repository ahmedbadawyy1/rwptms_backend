import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import { getRequiredConfig } from '@rwptms/shared';
import { WsGatewayModule } from './ws-gateway.module';

async function bootstrap() {
  const app = await NestFactory.create(WsGatewayModule);
  const config = app.get(ConfigService);
  const wsPort = Number(
    config.get<number>('WS_PORT') ??
      config.get<number>('RWPTMS_WS_PORT') ??
      3011,
  );

  app.connectMicroservice({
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

  await app.startAllMicroservices();
  // Bind to all interfaces so Socket.IO is reachable from other devices on the LAN.
  await app.listen(wsPort, '0.0.0.0');
}

bootstrap();

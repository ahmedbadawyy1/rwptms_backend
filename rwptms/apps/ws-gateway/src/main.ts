import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { WsGatewayModule } from './ws-gateway.module';

async function bootstrap() {
  const app = await NestFactory.create(WsGatewayModule);

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
    },
  });

  await app.startAllMicroservices();
  // Bind to all interfaces so Socket.IO is reachable from other devices on the LAN.
  await app.listen(3011, '0.0.0.0');
}

bootstrap();

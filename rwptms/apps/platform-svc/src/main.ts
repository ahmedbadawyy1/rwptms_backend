import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { PlatformSvcModule } from './platform-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(PlatformSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'platform-svc',
    },
  });
  await app.listen();
}
bootstrap();

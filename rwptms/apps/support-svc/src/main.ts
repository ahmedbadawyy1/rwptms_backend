import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { SupportSvcModule } from './support-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(SupportSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'support-svc',
    },
  });
  await app.listen();
}
bootstrap();

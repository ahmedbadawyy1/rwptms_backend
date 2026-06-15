import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { NotionSvcModule } from './notion-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(NotionSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'notion-svc',
    },
  });
  await app.listen();
}
bootstrap();

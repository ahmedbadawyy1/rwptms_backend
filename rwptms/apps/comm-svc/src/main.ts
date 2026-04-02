import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { CommSvcModule } from './comm-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(CommSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'comm-svc',
    },
  });
  await app.listen();
}
bootstrap();

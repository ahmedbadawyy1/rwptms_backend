import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { NotifSvcModule } from './notif-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(NotifSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'notif-svc',
    },
  });
  await app.listen();
}
bootstrap();

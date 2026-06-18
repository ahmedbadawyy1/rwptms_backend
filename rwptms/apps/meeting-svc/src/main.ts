import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { MeetingSvcModule } from './meeting-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(MeetingSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'meeting-svc',
    },
  });
  await app.listen();
}
bootstrap();

import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { UserSvcModule } from './user-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(UserSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'user-svc',
    },
  });
  await app.listen();
}
bootstrap();

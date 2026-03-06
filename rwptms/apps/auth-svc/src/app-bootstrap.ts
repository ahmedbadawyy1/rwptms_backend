import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { AuthSvcModule } from './auth-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(AuthSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'auth-svc',
    },
  });
  await app.listen();
}
bootstrap();

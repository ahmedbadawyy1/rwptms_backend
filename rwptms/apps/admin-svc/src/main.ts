import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { AdminSvcModule } from './admin-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(AdminSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'admin-svc',
    },
  });
  await app.listen();
}
bootstrap();

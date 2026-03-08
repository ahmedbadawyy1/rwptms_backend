/**
 * Entry point. @rwptms/shared resolves via node_modules/@rwptms/shared symlink (see scripts/link-shared.js).
 */
import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { TaskSvcModule } from './task-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(TaskSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'task-svc',
    },
  });
  await app.listen();
}
bootstrap();

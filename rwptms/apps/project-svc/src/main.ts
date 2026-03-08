/**
 * Entry point. @rwptms/shared resolves via node_modules/@rwptms/shared symlink (see scripts/link-shared.js).
 */
import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { ProjectSvcModule } from './project-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(ProjectSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'project-svc',
    },
  });
  await app.listen();
}
bootstrap();

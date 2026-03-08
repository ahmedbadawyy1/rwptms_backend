/**
 * Entry point. @rwptms/shared resolves via node_modules/@rwptms/shared symlink (see scripts/link-shared.js).
 */
import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { ScreenshotSvcModule } from './screenshot-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(ScreenshotSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'screenshot-svc',
    },
  });
  await app.listen();
}
bootstrap();

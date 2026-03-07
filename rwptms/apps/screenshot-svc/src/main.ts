/**
 * Register path alias for @rwptms/shared.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
const projectRoot = path.resolve(__dirname, '../../../../../../');
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: projectRoot,
  paths: { '@rwptms/shared': ['dist/libs/shared'], '@rwptms/shared/*': ['dist/libs/shared/*'] },
});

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

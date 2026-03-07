/**
 * Register path alias so Node can resolve @rwptms/shared when running compiled JS.
 * Run from monorepo root so process.cwd() is correct.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: process.cwd(),
  paths: {
    '@rwptms/shared': ['dist/libs/shared/src'],
    '@rwptms/shared/*': ['dist/libs/shared/src/*'],
  },
});

import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { TimeSvcModule } from './time-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(TimeSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'time-svc',
    },
  });
  await app.listen();
}
bootstrap();

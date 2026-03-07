/**
 * Register path alias so Node can resolve @rwptms/shared when running compiled JS.
 * Use __dirname so resolution works regardless of process.cwd().
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
// main.js lives at dist/apps/agent-svc/apps/agent-svc/src/main.js -> project root is 6 levels up (parent of dist)
const projectRoot = path.resolve(__dirname, '../../../../../../');

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: projectRoot,
  paths: {
    '@rwptms/shared': ['dist/libs/shared'],
    '@rwptms/shared/*': ['dist/libs/shared/*'],
  },
});

import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { AgentSvcModule } from './agent-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(AgentSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'agent-svc',
    },
  });
  await app.listen();
}
bootstrap();

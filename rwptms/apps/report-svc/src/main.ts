/**
 * Register path alias for @rwptms/shared when running compiled JS.
 * Find project root by walking up until we find dist/libs/shared.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs');
let dir = __dirname;
let projectRoot = path.resolve(__dirname, '../../../../../../');
while (dir !== path.dirname(dir)) {
  if (fs.existsSync(path.join(dir, 'dist', 'libs', 'shared'))) {
    projectRoot = dir;
    break;
  }
  dir = path.dirname(dir);
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: projectRoot,
  paths: { '@rwptms/shared': ['dist/libs/shared'], '@rwptms/shared/*': ['dist/libs/shared/*'] },
});

// Use require() so path registration runs before loading modules that use @rwptms/shared
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { NestFactory } = require('@nestjs/core');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Transport } = require('@nestjs/microservices');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ReportSvcModule } = require('./report-svc.module');

async function bootstrap() {
  const app = await NestFactory.createMicroservice(ReportSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'report-svc',
    },
  });
  await app.listen();
}
bootstrap();

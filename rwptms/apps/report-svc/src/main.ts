/**
 * Entry point. @rwptms/shared resolves via node_modules/@rwptms/shared symlink (see scripts/link-shared.js).
 */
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

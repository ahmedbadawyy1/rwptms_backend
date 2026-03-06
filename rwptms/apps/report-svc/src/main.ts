import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { ReportSvcModule } from './report-svc.module';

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

import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { Transport } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ComplianceSvcModule } from './compliance-svc.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice(ComplianceSvcModule, {
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'compliance-svc',
    },
  });
  await app.listen();
  const logger = new Logger('ComplianceSvc');
  logger.log(
    `NATS ready — handlers include ${NATS_PATTERNS.COMPLIANCE.LIST_DELETION_REQUESTS}`,
  );
}
bootstrap();

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import {
  getRequiredConfig,
  registerLivekitWebhookBodyParser,
} from '@rwptms/shared';
import { CommSvcModule } from './comm-svc.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(CommSvcModule, {
    rawBody: true,
  });
  registerLivekitWebhookBodyParser(app);
  const config = app.get(ConfigService);
  const httpPort = Number(config.get<number>('COMM_HTTP_PORT') ?? 3012);

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [
        getRequiredConfig(config, 'NATS_URL', {
          productionOnly: true,
          fallback: 'nats://localhost:4222',
        }),
      ],
      name: 'comm-svc',
    },
  });

  await app.startAllMicroservices();
  await app.listen(httpPort, '0.0.0.0');
}
bootstrap();

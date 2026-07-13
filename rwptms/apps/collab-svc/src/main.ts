import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import { getRequiredConfig } from '@rwptms/shared';
import { CollabSvcModule } from './collab-svc.module';

async function bootstrap() {
  const app = await NestFactory.create(CollabSvcModule);
  const config = app.get(ConfigService);
  const httpPort = Number(config.get<number>('COLLAB_HTTP_PORT') ?? 3025);

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [
        getRequiredConfig(config, 'NATS_URL', {
          productionOnly: true,
          fallback: 'nats://localhost:4222',
        }),
      ],
      name: 'collab-svc',
    },
  });

  await app.startAllMicroservices();
  await app.listen(httpPort, '0.0.0.0');
}
bootstrap();

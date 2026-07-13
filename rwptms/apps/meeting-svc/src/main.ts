import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import { getRequiredConfig } from '@rwptms/shared';
import { MeetingSvcModule } from './meeting-svc.module';

async function bootstrap() {
  const app = await NestFactory.create(MeetingSvcModule, { rawBody: true });
  const config = app.get(ConfigService);
  const httpPort = Number(config.get<number>('MEETING_HTTP_PORT') ?? 3014);

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [
        getRequiredConfig(config, 'NATS_URL', {
          productionOnly: true,
          fallback: 'nats://localhost:4222',
        }),
      ],
      name: 'meeting-svc',
    },
  });

  await app.startAllMicroservices();
  await app.listen(httpPort, '0.0.0.0');
}
bootstrap();

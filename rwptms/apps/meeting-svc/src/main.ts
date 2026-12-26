import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import {
  getRequiredConfig,
  pickLivekitConfigFromEnv,
  registerLivekitWebhookBodyParser,
} from '@rwptms/shared';
import { MeetingSvcModule } from './meeting-svc.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(
    MeetingSvcModule,
    { rawBody: true },
  );
  registerLivekitWebhookBodyParser(app);
  const config = app.get(ConfigService);
  // Fail at bootstrap in production if LiveKit credentials are missing or still the dev defaults.
  pickLivekitConfigFromEnv({
    LIVEKIT_API_KEY: config.get<string>('LIVEKIT_API_KEY'),
    LIVEKIT_API_SECRET: config.get<string>('LIVEKIT_API_SECRET'),
    LIVEKIT_WS_URL: config.get<string>('LIVEKIT_WS_URL'),
    LIVEKIT_HTTP_URL: config.get<string>('LIVEKIT_HTTP_URL'),
    NODE_ENV: process.env.NODE_ENV,
  });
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

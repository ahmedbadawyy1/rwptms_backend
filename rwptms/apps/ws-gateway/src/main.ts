import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Transport } from '@nestjs/microservices';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { getRequiredConfig } from '@rwptms/shared';
import { WsGatewayModule } from './ws-gateway.module';
import { RedisIoAdapter } from './redis-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create(WsGatewayModule);
  const config = app.get(ConfigService);
  const redisUrl = getRequiredConfig(config, 'REDIS_URL', {
    productionOnly: true,
    fallback: 'redis://localhost:6379',
  });
  const redisIoAdapter = new RedisIoAdapter(app, redisUrl);
  try {
    await redisIoAdapter.connectToRedis();
  } catch (err) {
    new Logger('WsBootstrap').warn(
      `Socket.IO Redis adapter unavailable (${err instanceof Error ? err.message : String(err)}); horizontal scaling disabled.`,
    );
  }
  app.useWebSocketAdapter(redisIoAdapter);
  const wsPort = Number(
    config.get<number>('WS_PORT') ??
      config.get<number>('RWPTMS_WS_PORT') ??
      3011,
  );

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [
        getRequiredConfig(config, 'NATS_URL', {
          productionOnly: true,
          fallback: 'nats://localhost:4222',
        }),
      ],
    },
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RWPTMS WS Gateway API')
    .setDescription(
      'HTTP endpoints exposed by the websocket gateway. Socket.IO events are documented in code and client integration guides. Prometheus scrape: GET /metrics (per instance; scrape each replica in production).',
    )
    .setVersion('1.0.0')
    .addTag('WS Gateway', 'Websocket gateway health and helper endpoints')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      tryItOutEnabled: true,
    },
    customSiteTitle: 'RWPTMS WS Gateway API',
  });
  const httpAdapter = app.getHttpAdapter();
  if (typeof httpAdapter.get === 'function') {
    httpAdapter.get(
      '/api/docs-json',
      (
        _req: unknown,
        res: {
          setHeader: (a: string, b: string) => void;
          json: (body: unknown) => void;
        },
      ) => {
        res.setHeader('Content-Type', 'application/json');
        res.json(document);
      },
    );
  }

  await app.startAllMicroservices();
  // Bind to all interfaces so Socket.IO is reachable from other devices on the LAN.
  await app.listen(wsPort, '0.0.0.0');
}

bootstrap();

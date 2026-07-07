import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { json, urlencoded } from 'express';
import { GlobalExceptionFilter } from '@rwptms/shared';
import { BillingSvcModule } from './billing-svc.module';

async function bootstrap() {
  // Hybrid app: NATS microservice + HTTP for Stripe webhooks
  const app = await NestFactory.create(BillingSvcModule, { bodyParser: false });

  // Raw body middleware for Stripe webhook signature verification (must run before json())
  app.use('/webhooks/stripe', json({
    verify: (req: any, _res, buf) => { req.rawBody = buf; },
  }));
  app.use(json());
  app.use(urlencoded({ extended: true }));

  // Consistent { success, error: { code, message } } envelope for HTTP errors
  app.useGlobalFilters(new GlobalExceptionFilter());

  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [process.env.NATS_URL ?? 'nats://localhost:4222'],
      name: 'billing-svc',
    },
  });

  await app.startAllMicroservices();
  const port = parseInt(process.env.BILLING_HTTP_PORT ?? '3020', 10);
  await app.listen(port);
}
bootstrap();

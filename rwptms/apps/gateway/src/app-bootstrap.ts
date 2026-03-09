import { NestFactory } from '@nestjs/core';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  const port = config.get<number>('GATEWAY_PORT') ?? config.get<number>('PORT') ?? 3000;
  const corsOrigins = (config.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',').map((s) => s.trim());

  app.use(helmet());
  app.enableCors({ origin: corsOrigins, credentials: true });
  // Global validation pipe is registered in AppModule (MultipartAwareValidationPipe) so file uploads work
  app.enableVersioning({ type: VersioningType.URI });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RWPTMS API — NestJS Microservices')
    .setDescription(
      'Remote Workforce Productivity & Task Management System v3.0\n\n' +
      'Single API Gateway in front of 11 microservices. Authenticate with **POST /v1/auth/login**, then use the returned **access_token** in the Authorize button or as `Authorization: Bearer <token>`.\n\n' +
      '**Base URL:** `http://localhost:3000` (or your gateway URL). All routes are versioned under `/v1`.',
    )
    .setVersion('3.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'RS256 JWT access token from login or refresh' },
      'access-token',
    )
    .addTag('Auth', 'Login, registration, MFA, token lifecycle')
    .addTag('Users', 'User profiles, organizations, teams')
    .addTag('Projects', 'Project management, Kanban boards')
    .addTag('Tasks', 'Task lifecycle, state machine, comments')
    .addTag('Time', 'Work sessions, task timers, breaks')
    .addTag('Agent', 'Desktop agent, activity monitoring, heartbeat')
    .addTag('App Classifications', 'App categorization for productivity')
    .addTag('Activity', 'Activity logs and today activity')
    .addTag('Screenshots', 'Screenshot capture and retrieval')
    .addTag('Reports', 'Productivity analytics, KPI alerts, exports')
    .addTag('Notifications', 'In-app notifications, webhooks')
    .addTag('Admin', 'Monitoring policy, audit logs, agent management')
    .addTag('Super Admin', 'Platform-wide org and system management')
    .addTag('Gateway', 'Root health')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      tryItOutEnabled: true,
    },
    customSiteTitle: 'RWPTMS API',
  });
  // Expose OpenAPI JSON for frontend codegen (e.g. openapi-generator, or fetch from app)
  const httpAdapter = app.getHttpAdapter();
  if (typeof httpAdapter.get === 'function') {
    httpAdapter.get('/api/docs-json', (_req: unknown, res: { setHeader: (a: string, b: string) => void; json: (body: unknown) => void }) => {
      res.setHeader('Content-Type', 'application/json');
      res.json(document);
    });
  }

  await app.listen(port);
  console.log(`Gateway running on port ${port}`);
}

bootstrap();

import { NestFactory } from '@nestjs/core';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import {
  getConfigCsv,
  getConfigValue,
  isPermissiveCorsList,
  isProductionEnv,
} from '@rwptms/shared';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const isProduction = isProductionEnv(config);

  const port =
    config.get<number>('GATEWAY_PORT') ?? config.get<number>('PORT') ?? 3000;
  const corsOrigins = getConfigCsv(config, 'CORS_ORIGINS');
  if (isProduction && corsOrigins.length === 0) {
    throw new Error('CORS_ORIGINS must be set in production.');
  }
  const corsOriginOption:
    | true
    | string[]
    | ((
        origin: string | undefined,
        cb: (err: Error | null, allow?: boolean) => void,
      ) => void) = isPermissiveCorsList(corsOrigins)
    ? true
    : !isProduction && corsOrigins.length === 0
      ? true
    : corsOrigins.length > 0
      ? corsOrigins
      : (
          origin: string | undefined,
          cb: (err: Error | null, allow?: boolean) => void,
        ) => {
          if (!origin) return cb(null, true);
          if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
            return cb(null, true);
          cb(null, false);
        };
  const publicGatewayUrl =
    getConfigValue(config, 'GATEWAY_URL') ??
    `http://localhost:${port}`;

  app.use(helmet());
  // CORS: for browser/Flutter web. Native Flutter desktop is not subject to CORS; "Connection failed" = server unreachable.
  app.enableCors({
    origin: corsOriginOption,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });
  // Global validation pipe is registered in AppModule (MultipartAwareValidationPipe) so file uploads work
  app.enableVersioning({ type: VersioningType.URI });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RWPTMS API — NestJS Microservices')
    .setDescription(
      'Remote Workforce Productivity & Task Management System v3.0\n\n' +
        'Single API Gateway in front of 11 microservices. Authenticate with **POST /v1/auth/login**, then use the returned **access_token** in the Authorize button or as `Authorization: Bearer <token>`.\n\n' +
        `**Base URL:** \`${publicGatewayUrl}\` (or your gateway URL). All routes are versioned under \`/v1\`.`,
    )
    .setVersion('3.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'RS256 JWT access token from login or refresh',
      },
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
    .addTag('Communication — Channels', 'Channel management, members, unread counts')
    .addTag('Communication — Messages', 'Send, edit, delete, react, pin, search messages')
    .addTag('Communication — Voice', 'Livekit voice/video rooms')
    .addTag('Notion — Pages', 'Workspace pages: folders, notes, docs, todo lists')
    .addTag('Notion — Blocks', 'Block editor: text, todos, rich blocks, batch save')
    .addTag('Notion — Share', 'Public share links (view-only, no login)')
    .addTag('Notion — Collaborators', 'Invite org members by email to view/comment/edit')
    .addTag('Notion — Comments', 'Threaded comments on pages')
    .addTag('Notion — Public', 'Anonymous public page access via share token')
    .addTag('Notion — Assets', 'Uploaded notion images (MinIO/S3)')
    .addTag(
      'Meetings',
      'Scheduled video meetings — create, invite, join via LiveKit, optional passcode & email reminders',
    )
    .addTag(
      'Meetings — Public',
      'Guest join flow via share link — no login required',
    )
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

  // Bind to all interfaces so the API is reachable from other devices on the LAN.
  // (Portal/agent clients should use the machine's LAN IP or DNS name, not localhost.)
  await app.listen(port, '0.0.0.0');
  console.log(`Gateway running on port ${port}`);
}

bootstrap();

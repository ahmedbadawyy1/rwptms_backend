import { NestFactory } from '@nestjs/core';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Transport } from '@nestjs/microservices';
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
  const rootDomain = config.get<string>('ROOT_DOMAIN')?.trim();
  if (isProduction && corsOrigins.length === 0 && !rootDomain) {
    throw new Error('CORS_ORIGINS or ROOT_DOMAIN must be set in production.');
  }

  // Build a wildcard origin matcher when ROOT_DOMAIN is set.
  // Allows: https://<any-slug>.<ROOT_DOMAIN>, https://portal.<ROOT_DOMAIN>, etc.
  const wildcardPattern = rootDomain
    ? new RegExp(`^https://.+\\.${rootDomain.replace(/\./g, '\\.')}$`)
    : null;

  const corsOriginOption:
    | true
    | string[]
    | ((
        origin: string | undefined,
        cb: (err: Error | null, allow?: boolean) => void,
      ) => void) = isPermissiveCorsList(corsOrigins)
    ? true
    : !isProduction && corsOrigins.length === 0 && !wildcardPattern
      ? true
      : (
          origin: string | undefined,
          cb: (err: Error | null, allow?: boolean) => void,
        ) => {
          if (!origin) return cb(null, true);
          // Allow localhost in non-production
          if (!isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
            return cb(null, true);
          }
          // Allow explicit list
          if (corsOrigins.length > 0 && corsOrigins.includes(origin)) {
            return cb(null, true);
          }
          // Allow any subdomain of ROOT_DOMAIN
          if (wildcardPattern && wildcardPattern.test(origin)) {
            return cb(null, true);
          }
          cb(null, false);
        };
  const publicGatewayUrl =
    getConfigValue(config, 'GATEWAY_URL') ??
    `http://localhost:${port}`;

  // Subscribe to NATS events (entitlement invalidation, org lifecycle)
  app.connectMicroservice({
    transport: Transport.NATS,
    options: {
      servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
      name: 'gateway-events',
      queue: 'gateway',
    },
  });
  await app.startAllMicroservices();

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
      'Taskio (RWPTMS) API — Remote Workforce Productivity & Task Management System v3.0\n\n' +
        'Single API Gateway in front of microservices. Authenticate with **POST /v1/auth/login**, then use the returned **access_token** in the Authorize button or as `Authorization: Bearer <token>`.\n\n' +
        '**Billing:** Public plan catalog at `GET /v1/billing/plans`. Org admins manage subscriptions via `POST /v1/billing/checkout`, `POST /v1/billing/portal`, `GET /v1/billing/usage`, `GET /v1/billing/invoices`, and `POST /v1/billing/downgrade`. Super admins configure plans via **Plan Builder** endpoints.\n\n' +
        '**Entitlements & quotas:** Premium endpoints may return `403` with `FEATURE_NOT_AVAILABLE`, `SUBSCRIPTION_INACTIVE`, `SUBSCRIPTION_READ_ONLY` (past_due), `TENANT_SUSPENDED`, `SEAT_LIMIT_REACHED`, `QUOTA_EXCEEDED`, or `PROJECT_LIMIT_REACHED`. Check `GET /v1/billing/usage` before hitting limits.\n\n' +
        '**Support:** Org members list tickets at `GET /v1/support/tickets`; org admins create and reply. Platform operators use `GET /v1/platform/support/tickets` with a **platform-access-token** from `POST /v1/platform/auth/login`.\n\n' +
        '**Compliance:** Org admins may request GDPR export or deletion at `POST /v1/compliance/gdpr/*`.\n\n' +
        '**Errors:** All endpoints return `{ success: false, error: { code, message, request_id?, details?, feature?, upgradeUrl? } }`. Stable `code` values are listed in `HTTP_STATUS_MAP` (e.g. `VALIDATION_ERROR`, `NOT_FOUND`, `UNAUTHORIZED`).\n\n' +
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
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Platform operator JWT from POST /v1/platform/auth/login (aud=platform)',
      },
      'platform-access-token',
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
    .addTag('Billing', 'Public plan catalog, checkout, Stripe portal, usage quotas, invoices, downgrades')
    .addTag(
      'Plan Builder (Super Admin)',
      'Feature catalog, plan/pricing editor, offers, enterprise overrides',
    )
    .addTag('Support', 'Customer support tickets — create, list, reply (org-scoped)')
    .addTag('Platform Support', 'Cross-tenant support queue for platform operators')
    .addTag('Platform Coupons', 'Promotional coupon CRUD for platform admins')
    .addTag('Platform Analytics', 'SaaS metrics: MRR, subscriptions, tenant counts')
    .addTag('Compliance', 'GDPR data export and deletion requests')
    .addTag('Enterprise', 'SSO/SAML and custom domain stubs (Enterprise plan)')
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
    .addTag('Integrations', 'API keys, OAuth2, public integration endpoints')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  const PUBLIC_OPENAPI_TAGS = new Set([
    'Integrations',
    'Tasks',
    'Projects',
    'Notifications',
  ]);
  const publicDocument = {
    ...document,
    info: {
      ...document.info,
      title: 'RWPTMS Public Integrations API',
      description:
        'Public REST API for third-party integrations: tasks, projects, webhooks, and API keys. ' +
        'Authenticate with `Authorization: Bearer tk_live_...` or `X-API-Key`.',
    },
    paths: Object.fromEntries(
      Object.entries(document.paths ?? {}).filter(([, pathItem]) =>
        Object.values(pathItem ?? {}).some((op) => {
          const tags = (op as { tags?: string[] })?.tags ?? [];
          return tags.some((t) => PUBLIC_OPENAPI_TAGS.has(t));
        }),
      ),
    ),
  };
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
    httpAdapter.get(
      '/api/public/openapi.json',
      (
        _req: unknown,
        res: {
          setHeader: (a: string, b: string) => void;
          json: (body: unknown) => void;
        },
      ) => {
        res.setHeader('Content-Type', 'application/json');
        res.json(publicDocument);
      },
    );
  }

  // Bind to all interfaces so the API is reachable from other devices on the LAN.
  // (Portal/agent clients should use the machine's LAN IP or DNS name, not localhost.)
  await app.listen(port, '0.0.0.0');
  console.log(`Gateway running on port ${port}`);
}

bootstrap();

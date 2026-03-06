# RWPTMS — Cursor AI Task Prompts
### Remote Workforce Productivity & Task Management System
### NestJS Microservices — Complete Build Guide

> **How to use:** Copy each task prompt block into Cursor's AI chat (CMD+L or CMD+K).
> Complete each task fully before moving to the next. Tasks are ordered by dependency.

---

## PHASE 1 — PROJECT SCAFFOLDING & INFRASTRUCTURE

---

### TASK 01 — Initialize NestJS Monorepo

```
Create a NestJS v10 monorepo project called "rwptms" using the Nest CLI monorepo mode.

Run the following setup steps:

1. Initialize the monorepo:
   nest new rwptms --package-manager pnpm
   cd rwptms
   Convert to monorepo: nest generate app gateway

2. Generate all 11 microservice apps:
   nest generate app auth-svc
   nest generate app user-svc
   nest generate app project-svc
   nest generate app task-svc
   nest generate app time-svc
   nest generate app agent-svc
   nest generate app screenshot-svc
   nest generate app report-svc
   nest generate app notif-svc
   nest generate app admin-svc
   nest generate app ws-gateway

3. Generate the shared library:
   nest generate library shared

4. Create this exact folder structure inside libs/shared/src/:
   guards/           (JwtAuthGuard, RolesGuard, AgentGuard)
   decorators/       (@Roles, @CurrentUser, @OrgId)
   dto/              (base DTOs)
   events/           (NATS event pattern constants)
   interfaces/       (IUser, IOrg, IJwtPayload, ITokenPayload)
   filters/          (GlobalExceptionFilter)
   interceptors/     (RequestIdInterceptor, AuditInterceptor, TimeoutInterceptor)
   enums/            (Role, UserStatus, TaskStatus, etc.)
   constants/        (HTTP_STATUS_MAP for error codes)

5. Create the root nest-cli.json with monorepo config listing all apps and the shared library.

6. Install root-level dependencies:
   pnpm add @nestjs/common @nestjs/core @nestjs/microservices @nestjs/platform-express
   pnpm add @nestjs/config @nestjs/jwt @nestjs/passport @nestjs/throttler
   pnpm add @nestjs/typeorm @nestjs/schedule @nestjs/bull
   pnpm add @nestjs/websockets @nestjs/platform-socket.io
   pnpm add nats passport passport-jwt passport-local
   pnpm add typeorm pg redis ioredis bullmq
   pnpm add class-validator class-transformer
   pnpm add bcrypt argon2 uuid jsonwebtoken
   pnpm add helmet cors @nestjs/swagger swagger-ui-express
   pnpm add sharp multer @aws-sdk/client-s3
   pnpm add nodemailer @nestjs-modules/mailer handlebars
   pnpm add rxjs reflect-metadata
   pnpm add -D @types/bcrypt @types/multer @types/passport-jwt @types/uuid
   pnpm add -D typescript @types/node ts-node tsconfig-paths

7. Create the root tsconfig.json with:
   strict: true, experimentalDecorators: true, emitDecoratorMetadata: true,
   paths configured for @app/* and @lib/shared

8. Create root .env.example with ALL environment variables needed.

Final root folder structure:
rwptms/
  apps/ (gateway, auth-svc, user-svc, project-svc, task-svc, time-svc,
         agent-svc, screenshot-svc, report-svc, notif-svc, admin-svc, ws-gateway)
  libs/shared/
  docker-compose.yml
  nest-cli.json
  package.json
  tsconfig.json
  .env.example
```

---

### TASK 02 — Docker Compose Infrastructure

```
Create a complete docker-compose.yml at the project root for all RWPTMS infrastructure.

Include the following containers:

1.  postgres-auth        → DB: rwptms_auth        → port 5433:5432
2.  postgres-users       → DB: rwptms_users        → port 5434:5432
3.  postgres-projects    → DB: rwptms_projects     → port 5435:5432
4.  postgres-tasks       → DB: rwptms_tasks        → port 5436:5432
5.  postgres-time        → DB: rwptms_time         → port 5437:5432
6.  postgres-agent       → DB: rwptms_agent        → port 5438:5432
7.  postgres-screenshots → DB: rwptms_screenshots  → port 5439:5432
8.  postgres-reports     → DB: rwptms_reports      → port 5440:5432
9.  postgres-notif       → DB: rwptms_notif        → port 5441:5432
10. postgres-admin       → DB: rwptms_admin        → port 5442:5432
11. redis (Redis 7 Alpine) → port 6379, maxmemory 256mb, allkeys-lru policy
12. nats (NATS 2 Alpine with JetStream: -js flag) → port 4222, monitoring 8222
13. minio (S3-compatible storage) → port 9000 API, 9001 console
14. mailhog (SMTP dev catcher) → port 1025 SMTP, 8025 web UI

All services share network: rwptms_network
All Postgres services use POSTGRES_USER and POSTGRES_PASSWORD from .env

Also create:
- docker-compose.override.yml for hot-reload dev mounts
- Makefile with: make up, make down, make logs, make db-reset, make fresh
```

---

### TASK 03 — Shared Library: Enums, Interfaces & Constants

```
Build out the complete libs/shared/src/ foundation used by ALL services.

FILE 1: libs/shared/src/enums/index.ts
Export all system enums:
- Role: super_admin, org_admin, manager, employee
- UserStatus: active, inactive, invited, suspended
- ProjectStatus: planning, active, on_hold, completed, archived
- TaskStatus: todo, in_progress, review, done, cancelled
- TaskPriority: critical, high, medium, low
- SessionStatus: active, paused, completed
- WorkSessionStatus: active, on_break, completed
- BreakType: short_break, lunch_break, other
- ActivityType: active, idle
- AppCategory: productive, neutral, distracting, uncategorized
- NotificationType: task_overdue, task_assigned, kpi_breach, report_ready, session_reminder, team_milestone, system_alert
- ScreenshotStatus: pending, uploaded, failed, deleted
- AuditAction: create, update, delete, login, logout, export, config_change

Also export ROLE_HIERARCHY map: { super_admin:4, org_admin:3, manager:2, employee:1 }

FILE 2: libs/shared/src/interfaces/index.ts
TypeScript interfaces:
- IJwtPayload: { sub, org, role, jti, iat, exp }
- IAuthUser: { userId, orgId, role }
- IUser: { id, email, firstName, lastName, role, status, orgId, timezone }
- IOrg: { id, name, slug, plan, timezone, workStartTime, workEndTime }
- IPaginationMeta: { page, perPage, total, totalPages }
- IApiResponse<T>: { success, data?, meta?, requestId }
- IErrorResponse: { success: false, error: { code, message, details?, requestId } }

FILE 3: libs/shared/src/events/nats-patterns.constants.ts
Export ALL NATS message pattern strings as typed constants objects:
AUTH_PATTERNS, USER_PATTERNS, PROJECT_PATTERNS, TASK_PATTERNS, TIME_PATTERNS,
AGENT_PATTERNS, REPORT_PATTERNS, NOTIF_PATTERNS, ADMIN_PATTERNS

Examples:
AUTH_PATTERNS.LOGIN = 'auth.login'
AUTH_PATTERNS.VALIDATE_TOKEN = 'auth.validate_token'
TASK_PATTERNS.CHANGE_STATUS = 'task.change_status'
TIME_PATTERNS.CHECKIN = 'time.checkin'

Include ALL patterns for every service operation.

FILE 4: libs/shared/src/constants/error-codes.constants.ts
HTTP_STATUS_MAP mapping all error codes to HTTP status numbers:
VALIDATION_ERROR:400, INVALID_CHECKSUM:400, INVALID_FILE_TYPE:400,
UNAUTHORIZED:401, TOKEN_EXPIRED:401, REFRESH_TOKEN_INVALID:401,
TOKEN_REUSE_DETECTED:401, MFA_REQUIRED:401,
FORBIDDEN:403, SCREENSHOTS_DISABLED:403, ACCOUNT_SUSPENDED:403,
NOT_FOUND:404, ACTIVE_SESSION_EXISTS:409, SCREENSHOT_INTERVAL:409,
PAYLOAD_TOO_LARGE:413, INVALID_STATE_TRANSITION:422,
RATE_LIMIT_EXCEEDED:429, INTERNAL_ERROR:500, SERVICE_UNAVAILABLE:503

FILE 5: libs/shared/src/dto/pagination.dto.ts
PaginationDto with @IsOptional @IsInt @Min(1) on page (default 1) and perPage (default 25, max 100)

Export everything from libs/shared/src/index.ts barrel file.
```

---

### TASK 04 — Shared Library: Guards, Decorators & Filters

```
Build all shared guards, decorators, interceptors, and filters in libs/shared/src/.

FILE 1: libs/shared/src/decorators/roles.decorator.ts
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);

FILE 2: libs/shared/src/decorators/current-user.decorator.ts
createParamDecorator that returns request.user (the IAuthUser set by JwtAuthGuard)

FILE 3: libs/shared/src/decorators/org-id.decorator.ts
createParamDecorator that returns request.user.orgId

FILE 4: libs/shared/src/guards/roles.guard.ts
RolesGuard implements CanActivate:
- Get required roles from reflector (handler + class metadata)
- If none required: return true (public route)
- Get user from request
- Check: requiredRoles.some(r => ROLE_HIERARCHY[user.role] >= ROLE_HIERARCHY[r])

FILE 5: libs/shared/src/filters/global-exception.filter.ts
GlobalExceptionFilter implements ExceptionFilter — implements spec section 11.2 EXACTLY:
- Catch RpcException: look up HTTP status from HTTP_STATUS_MAP, return safe error envelope
- Catch HttpException: return VALIDATION_ERROR with details
- Catch unknown errors: return INTERNAL_ERROR, NEVER expose stack trace
- Always include request_id from X-Request-ID header in error response

FILE 6: libs/shared/src/interceptors/request-id.interceptor.ts
- Generate uuid v4 on each request
- Set X-Request-ID on both request and response headers
- Store as request.requestId for downstream use

FILE 7: libs/shared/src/interceptors/timeout.interceptor.ts
- Apply RxJS timeout(30000) on all routes
- Throw SERVICE_UNAVAILABLE RpcException on timeout

FILE 8: libs/shared/src/interceptors/audit.interceptor.ts
- Only fires on POST, PUT, PATCH, DELETE methods
- After response: fire-and-forget emit to admin-svc 'audit.log'
- Payload: { userId, orgId, method, path, statusCode, ip, requestId, timestamp }
- Inject optional ClientProxy with @Optional() so it doesn't crash if admin-svc is down

Export all from index.ts barrel file.
```

---

## PHASE 2 — API GATEWAY

---

### TASK 05 — API Gateway: Core Setup & Security

```
Build the complete API Gateway in apps/gateway/src/. This is the ONLY external entry point (port 3000).

FILE 1: apps/gateway/src/main.ts
- Listen on port 3000 (from env GATEWAY_PORT)
- Enable NestJS URI versioning: app.enableVersioning({ type: VersioningType.URI })
- Global: app.use(helmet())
- Global: app.enableCors({ origin: CORS_ORIGINS.split(','), credentials: true })
- Global pipe: new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })
- Global filter: GlobalExceptionFilter
- Global interceptors: RequestIdInterceptor, TimeoutInterceptor
- Swagger at /api/docs
- Log: "Gateway running on port 3000"

FILE 2: apps/gateway/src/app.module.ts
- ConfigModule.forRoot({ isGlobal: true })
- ThrottlerModule.forRootAsync with Redis store, global: [{ ttl: 900, limit: 100 }]
- PassportModule, JwtModule (RS256 public key from env, algorithm RS256)
- ClientsModule.registerAsync for ALL 10 services (AUTH_SERVICE, USER_SERVICE, etc.)
  Each with: { transport: Transport.NATS, options: { servers: [configService.get('NATS_URL')] } }
- APP_GUARD: ThrottlerGuard
- APP_FILTER: GlobalExceptionFilter
- APP_INTERCEPTOR: RequestIdInterceptor, AuditInterceptor, TimeoutInterceptor

FILE 3: apps/gateway/src/auth/jwt.strategy.ts
JwtStrategy extends PassportStrategy(Strategy):
- Extract from Authorization Bearer header
- RS256 public key from ConfigService JWT_PUBLIC_KEY
- In validate(payload: IJwtPayload):
  1. Check Redis: GET 'blacklist:{payload.jti}' → throw UnauthorizedException('TOKEN_REVOKED') if found
  2. Return IAuthUser: { userId: payload.sub, orgId: payload.org, role: payload.role }

FILE 4: apps/gateway/src/auth/jwt-auth.guard.ts
JwtAuthGuard extends AuthGuard('jwt'):
handleRequest(err, user, info):
  if info?.name === 'TokenExpiredError': throw new UnauthorizedException('TOKEN_EXPIRED')
  if err || !user: throw err || new UnauthorizedException('UNAUTHORIZED')
  return user

FILE 5: apps/gateway/src/common/helpers/response.helper.ts
wrapResponse<T>(data: T, meta?: IPaginationMeta, requestId?: string): IApiResponse<T>
Returns: { success: true, data, meta?, requestId }
```

---

### TASK 06 — API Gateway: Auth & User Controllers

```
Build the auth and user controllers in the gateway. No business logic here — only proxy via NATS.

FILE 1: apps/gateway/src/controllers/auth.controller.ts
@Controller({ path: 'auth', version: '1' })

Implement all 12 endpoints from spec section 3.2:
- POST register (Public, @Throttle 5/hour) → AUTH_PATTERNS.REGISTER
- POST login (Public, @Throttle 10/15min) → AUTH_PATTERNS.LOGIN
- POST refresh (Public) → AUTH_PATTERNS.REFRESH
- POST logout (JwtAuthGuard) → AUTH_PATTERNS.LOGOUT
- POST logout-all (JwtAuthGuard) → AUTH_PATTERNS.LOGOUT_ALL
- POST forgot-password (Public, @Throttle 5/hour) → AUTH_PATTERNS.FORGOT_PASSWORD
- POST reset-password (Public) → AUTH_PATTERNS.PASSWORD_RESET
- POST mfa/setup (JwtAuthGuard) → AUTH_PATTERNS.MFA_SETUP
- POST mfa/verify (JwtAuthGuard) → AUTH_PATTERNS.MFA_VERIFY
- POST mfa/disable (JwtAuthGuard) → AUTH_PATTERNS.MFA_DISABLE
- POST mfa/challenge (Public, uses mfa_token in body) → AUTH_PATTERNS.MFA_CHALLENGE
- POST invite/accept (Public) → AUTH_PATTERNS.INVITE_ACCEPT

DTOs to create (all with class-validator decorators):
RegisterDto { orgName, email, password(@MinLength(8)), firstName, lastName, timezone }
LoginDto { email(@IsEmail), password(@MinLength(8)), device_info?(optional object) }
RefreshDto { refresh_token: string }
MfaVerifyDto { code(@Length(6,6)) }
MfaChallengeDto { mfa_token: string, code: string }
AcceptInviteDto { token: string, password(@MinLength(8)), firstName, lastName }

FILE 2: apps/gateway/src/controllers/user.controller.ts
@Controller({ version: '1' }) — routes mixed between /auth/me, /organizations/me, /users/*, /teams/*

Implement all 19 endpoints from spec section 4.1.
Each handler: extract @CurrentUser() user, pass { userId, orgId, ...dto/params } to microservice.
Pattern: return this.wrapResponse(await firstValueFrom(this.userClient.send(PATTERN, payload)))

Use @Roles() + RolesGuard for protected endpoints.
Use @Query() with DTOs for paginated list endpoints.
```

---

### TASK 07 — API Gateway: Project, Task & Time Controllers

```
Build gateway controllers for projects, tasks, and time tracking.

FILE 1: apps/gateway/src/controllers/project.controller.ts
Implement all 12 endpoints from spec section 5.1.
Key DTOs:
CreateProjectDto { name(@MinLength(2)), description?, startDate?(ISO), targetDate?(ISO), teamIds?(uuid[]), color?(hex), estimatedHours? }
CreateColumnDto { name, color?, position? }
ReorderColumnsDto { columnIds: string[] }  (ordered array)
AddMemberDto { userId: string, role: 'owner'|'contributor'|'viewer' }

FILE 2: apps/gateway/src/controllers/task.controller.ts
Implement all 15 endpoints from spec section 6.1.
Key DTOs:
CreateTaskDto { projectId, columnId, title(@MinLength(1),@MaxLength(500)), description?, assigneeId?, priority?(TaskPriority), dueDate?, estimatedHours?, tags?(string[]), parentTaskId? }
ChangeStatusDto { status: TaskStatus, comment? }
ReorderTaskDto { columnId: string, position: number }
CreateCommentDto { content(@MinLength(1)) }
AddDependencyDto { dependsOnId: string(@IsUUID) }

FILE 3: apps/gateway/src/controllers/time.controller.ts
Implement all 14 endpoints from spec section 7.1.
Key DTOs:
StartBreakDto { breakType: BreakType }
CorrectSessionDto { checkedInAt?: string(ISO), checkedOutAt?: string(ISO), reason(@MinLength(10)) }

All controllers must:
1. Have full Swagger @ApiTags, @ApiOperation, @ApiResponse decorators
2. Use @HttpCode(201) on creation endpoints
3. Pass userId and orgId in every NATS payload
4. Return firstValueFrom(client.send(...)) wrapped in wrapResponse()
5. Use @Query() with PaginationDto for list endpoints
```

---

### TASK 08 — API Gateway: Agent, Screenshot, Report, Notif & Admin Controllers

```
Build the remaining gateway controllers.

FILE 1: apps/gateway/src/controllers/agent.controller.ts
Implement all 12 endpoints from spec section 8.1.
Agent endpoints use @UseGuards(AgentJwtGuard) — same as JwtAuthGuard but validates agent-specific claims.
ActivityBatchDto { workSessionId(@IsUUID), records: ActivityRecordDto[] }
ActivityRecordDto { appName, windowTitle?, activityType, startedAt(ISO), endedAt?(ISO), durationSecs? }
HeartbeatDto { currentApp, activityType: ActivityType, orgId }
@Throttle({ default: { limit: 30, ttl: 60000 } }) on /agent/activity/batch

FILE 2: apps/gateway/src/controllers/screenshot.controller.ts
Implement all 6 endpoints from spec section 9.1.
POST /screenshots/upload uses @UseInterceptors(FileInterceptor('screenshot')) for multipart.
Pass file buffer + metadata to screenshot-svc via NATS.

FILE 3: apps/gateway/src/controllers/report.controller.ts
Implement all 14 endpoints from spec section 9.2.
ReportQueryDto { startDate, endDate, userId?, teamId?, period? } for all report queries.

FILE 4: apps/gateway/src/controllers/notification.controller.ts
Implement all 13 endpoints from spec section 9.3.

FILE 5: apps/gateway/src/controllers/admin.controller.ts
Implement all 11 endpoints from spec section 10.1.
Super admin routes (/super-admin/*) require @Roles(Role.SUPER_ADMIN).
UpdatePolicyDto with full validation: screenshotsEnabled, intervalMins(1-60), retentionDays(7-365), idleThresholdMins(1-30), trackWindowTitles, employeesCanViewOwn.
```

---



## PHASE 3 — MICROSERVICES

---

### TASK 09 — auth-svc: Complete Authentication Service

```
Build the complete auth-svc in apps/auth-svc/src/. Port 3001. Database: rwptms_auth.

ENTITIES (TypeORM):
AuthUser: id(uuid pk), email(unique), passwordHash, status(enum: active|invited|suspended|inactive|locked_temp),
  mfaEnabled(bool default false), mfaSecret(varchar nullable, AES-256 encrypted),
  failedLoginAttempts(int default 0), lockedUntil(timestamptz nullable), lastLoginAt(timestamptz nullable)

RefreshToken: id, userId(FK→AuthUser), tokenHash(unique), expiresAt, revokedAt nullable, ipAddress, userAgent, createdAt

MfaSecret: id, userId(unique FK), encryptedSecret, backupCodes(jsonb array), createdAt

PasswordResetToken: id, userId(FK), tokenHash(unique), expiresAt, usedAt nullable, ipAddress

SERVICES:
token.service.ts:
- generateTokenPair(userId, orgId, role): generates RS256 access token (15min, claims: sub,org,role,jti=uuid) + refresh token (7d, stores bcrypt hash in DB)
- verifyAccessToken(token): validates RS256 signature, returns payload
- rotateRefreshToken(oldToken, ip): finds by hash, checks not revoked, detects reuse attack, revokes old, issues new pair
- revokeAllUserTokens(userId): sets revokedAt on all active tokens, blacklists all JTIs in Redis
- blacklistJti(jti, ttlSeconds): Redis SET 'blacklist:{jti}' with TTL

mfa.service.ts:
- generateMfaSecret(): generates 32-char base32 TOTP secret, encrypts with AES-256-GCM, returns {encryptedSecret, otpauthUri, backupCodes}
- verifyTotpCode(userId, code): decrypts secret, validates TOTP with ±1 window (30s drift)
- generateBackupCodes(): 8 random 8-char codes, stored as bcrypt hashes

password.service.ts:
- hashPassword(plain): bcrypt cost factor 12
- verifyPassword(plain, hash): bcrypt.compare timing-safe

CONTROLLER — ALL @MessagePattern handlers:
AUTH_PATTERNS.REGISTER: validate email unique → hash password → create AuthUser status=invited → emit user.registered
AUTH_PATTERNS.LOGIN (9-step flow from spec section 3.4):
  1. Find user, return generic error if not found
  2. Check Redis failed_attempts:{userId}, apply progressive delay: 200ms * count after 3rd attempt
  3. bcrypt.compare — increment counter on failure, lock account at 10 failures in 30min
  4. Check status=active, throw ACCOUNT_SUSPENDED if not
  5. If mfa_enabled: issue 5-min MFA JWT (audience=mfa-challenge), return {status:'mfa_required', mfa_token}
  6. Generate RS256 access token (15min): {sub:userId, org:orgId, role, jti:uuid()}
  7. Generate RS256 refresh token (7d): store bcrypt hash with device fingerprint
  8. SET Redis 'blacklist:{jti}' placeholder + emit audit event
  9. Clear failed_attempts counter, update lastLoginAt

AUTH_PATTERNS.REFRESH: find token by hash → check not revoked/expired → detect reuse attack → issue new pair
AUTH_PATTERNS.VALIDATE_TOKEN: check Redis blacklist → return {userId,orgId,role} or throw
AUTH_PATTERNS.LOGOUT: revoke refresh token + blacklist its access token JTI
AUTH_PATTERNS.LOGOUT_ALL: revoke all refresh tokens, blacklist all active JTIs
AUTH_PATTERNS.MFA_SETUP: generate secret, return {otpauthUri, qrCodeBase64, backupCodes}
AUTH_PATTERNS.MFA_VERIFY: verify TOTP, set mfaEnabled=true
AUTH_PATTERNS.MFA_CHALLENGE: validate MFA token, verify TOTP, issue full token pair
AUTH_PATTERNS.FORGOT_PASSWORD: generate reset token, store hash, emit email.send event
AUTH_PATTERNS.PASSWORD_RESET: validate token, update hash, revoke all tokens
AUTH_PATTERNS.REVOKE_USER: revoke all tokens (called by user-svc on deactivate)
AUTH_PATTERNS.INVITE_ACCEPT: validate invitation token hash → return {valid, orgId, email, role}

All RpcExceptions must use string codes matching HTTP_STATUS_MAP keys.
Never expose bcrypt timing in error responses.
```

---

### TASK 10 — user-svc: Users, Teams & Organizations

```
Build the complete user-svc in apps/user-svc/src/. Port 3002. Database: rwptms_users.

ENTITIES:
Organization: id, name, slug(unique), logoUrl, plan(default:'starter'), maxUsers(default:10),
  timezone(default:'UTC'), workStartTime(time), workEndTime(time), workDays(varchar default:'1,2,3,4,5'),
  isActive(bool), createdAt, updatedAt

User (profile only — no auth fields): id, organizationId(FK), email(unique), firstName, lastName,
  avatarUrl, role(Role enum), status(UserStatus enum), department, jobTitle, phone, timezone,
  createdAt, updatedAt

Team: id, organizationId(FK), name, description, managerId(FK→User nullable), color, createdAt, updatedAt
TeamMember: id, teamId(FK), userId(FK), joinedAt — UNIQUE(teamId, userId)

SERVICES:
user.service.ts:
- assertSameOrg(userId, orgId): verify user belongs to org, throw FORBIDDEN if not
- listUsers(orgId, filters, pagination): scoped query with role/status/search/teamId filters
- getUser(id, requestOrgId): fetch + assertSameOrg
- updateUser(id, dto, requestOrgId): update allowed fields, emit events on role/status change
- deactivateUser(id, orgId): set status=inactive, emit user.deactivated

team.service.ts:
- createTeam, updateTeam, deleteTeam (unassign all members first)
- addMember(teamId, userId): insert TeamMember, emit team.member_added
- removeMember(teamId, userId): delete TeamMember

CONTROLLER — ALL @MessagePattern handlers for every user-svc pattern:
GET_ME, UPDATE_ME, CHANGE_PASSWORD (proxy to auth-svc), GET_ORG, UPDATE_ORG, GET_ORG_STATS,
LIST_USERS (paginated), INVITE_USER, INVITE_BULK, GET_USER, UPDATE_USER, DEACTIVATE_USER,
GET_ACTIVITY_SUMMARY (calls agent-svc for 7/30 day data), LIST_TEAMS, CREATE_TEAM, UPDATE_TEAM,
DELETE_TEAM, ADD_TEAM_MEMBER, REMOVE_TEAM_MEMBER

NATS Events to emit:
- user.invited: { userId, email, orgId, invitationToken, role }
- user.deactivated: { userId, orgId }
- user.role_changed: { userId, orgId, oldRole, newRole }
- team.member_added: { teamId, userId, orgId }

@EventPattern('user.deactivated'): call auth-svc AUTH_PATTERNS.REVOKE_USER

CRITICAL: Every query must include WHERE organizationId = :orgId. Never leak cross-org data.
```

---

### TASK 11 — project-svc: Projects & Kanban

```
Build the complete project-svc in apps/project-svc/src/. Port 3003. Database: rwptms_projects.

ENTITIES:
Project: id, organizationId(FK), name, description, status(ProjectStatus), ownerId(FK→User),
  startDate(date nullable), targetDate(date nullable), completedAt(timestamptz nullable),
  estimatedHours(decimal nullable), color(varchar nullable), isArchived(bool default false), createdAt, updatedAt

ProjectMember: id, projectId(FK), userId(FK), role(varchar default:'contributor'), joinedAt
  UNIQUE(projectId, userId)

ProjectTeam: id, projectId(FK), teamId(FK) — UNIQUE(projectId, teamId)

KanbanColumn: id, projectId(FK), name, position(int), color(varchar nullable), isDoneCol(bool default false)
  Index: UNIQUE(projectId, position)

SERVICES:
project.service.ts:
- assertMembership(userId, projectId): check ProjectMember exists, throw FORBIDDEN if not
- getKanbanBoard(projectId): return columns ordered by position, each with tasks ordered by position
  Each task includes: id, title, priority, assignee{name,avatarUrl}, dueDate, estimatedHours, actualHours,
  status, isOverdue(dueDate < today && status != done), hasActiveTimer(flag from time-svc)
- computeProgress(projectId): { todoCount, inProgressCount, reviewCount, doneCount, completionPct }

column.service.ts:
- reorderColumns(projectId, columnIds): update position for all columns atomically in a transaction

CONTROLLER @MessagePattern handlers:
PROJECT_PATTERNS.CREATE:
  1. Create Project record
  2. Auto-create 4 KanbanColumns: To Do(pos:1), In Progress(pos:2), Review(pos:3), Done(pos:4,isDoneCol:true)
  3. Add creator as ProjectMember with role='owner'
  4. Return project with columns

PROJECT_PATTERNS.LIST: paginated, where userId is member OR orgId matches, include progress stats
PROJECT_PATTERNS.GET_BY_ID: assertMembership, return full detail with members, teams, columns, stats
PROJECT_PATTERNS.UPDATE: assert owner or org_admin, update fields
PROJECT_PATTERNS.ARCHIVE: set isArchived=true, emit project.archived
PROJECT_PATTERNS.GET_KANBAN: assertMembership, return full board
PROJECT_PATTERNS.REORDER_COLUMNS: update positions in transaction
PROJECT_PATTERNS.ADD_COLUMN: append at end position
PROJECT_PATTERNS.DELETE_COLUMN: verify no tasks in column, delete

@EventPattern('team.member_added'): syncTeamMembership — add user to all projects assigned to that team
```

---

### TASK 12 — task-svc: Tasks, State Machine & Comments

```
Build the complete task-svc in apps/task-svc/src/. Port 3004. Database: rwptms_tasks.

ENTITIES:
Task: id, projectId(FK), columnId(FK→KanbanColumn), parentTaskId(FK→Task nullable),
  title, description(text nullable), assigneeId(FK→User nullable), createdBy(FK→User),
  status(TaskStatus), priority(TaskPriority), dueDate(date nullable),
  estimatedHours(decimal nullable), actualHours(decimal default 0), position(int default 0),
  tags(text[] simple-array), completedAt(timestamptz nullable), isArchived(bool), createdAt, updatedAt

TaskDependency: id, taskId(FK→Task), dependsOnId(FK→Task), createdAt
  UNIQUE(taskId, dependsOnId), CHECK(taskId <> dependsOnId)

TaskComment: id, taskId(FK), userId(FK), content(text), isEdited(bool), createdAt, updatedAt
TaskAttachment: id, taskId(FK), uploadedBy(FK), fileName, fileSize(bigint), fileType, storagePath, createdAt
TaskHistory: id, taskId(FK), changedBy(FK), fieldName, oldValue(text), newValue(text), changedAt
  IMPORTANT: This table is append-only, never update or delete rows.

SERVICES:
task-state-machine.service.ts — implement spec section 6.2 EXACTLY:

VALID_TRANSITIONS:
  todo → [in_progress, cancelled]
  in_progress → [review, done, cancelled]
  review → [in_progress, done, cancelled]
  done → [in_progress]
  cancelled → []  (terminal)

MANAGER_ONLY_TRANSITIONS: [(in_progress,done), (done,in_progress), (review,done), (*,cancelled)]

validateTransition(from, to, role, userId, task):
  - if cancelled → any: always throw INVALID_STATE_TRANSITION
  - if to not in VALID_TRANSITIONS[from]: throw INVALID_STATE_TRANSITION
  - if transition is manager-only: verify role >= manager, else throw FORBIDDEN
  - if in_progress → review: verify userId === task.assigneeId, else throw FORBIDDEN

CONTROLLER @MessagePattern handlers:
TASK_PATTERNS.CREATE: create task at max+1 position, record TaskHistory entry, emit task.created
TASK_PATTERNS.GET_BY_ID: return task with comments(ordered), attachments, history, dependencies
TASK_PATTERNS.UPDATE: update fields, record TaskHistory for each changed field, emit task.updated
TASK_PATTERNS.CHANGE_STATUS:
  1. Load task with current status
  2. validateTransition() — throws on invalid
  3. Update task.status, move to matching column (auto-find column where isDoneCol matches)
  4. If → done: set completedAt = now()
  5. Record TaskHistory: { fieldName:'status', oldValue, newValue }
  6. Emit correct event: task.started | task.in_review | task.completed | task.rejected | task.reopened | task.cancelled
  7. Everything in a DB transaction

TASK_PATTERNS.REORDER: update position + columnId, shift other tasks (transaction)
TASK_PATTERNS.ARCHIVE: set isArchived=true, close open time sessions via emit
TASK_PATTERNS.ADD_COMMENT: create TaskComment, emit task.comment_added
TASK_PATTERNS.UPDATE_COMMENT: assert userId is comment owner, update content, set isEdited=true
TASK_PATTERNS.DELETE_COMMENT: assert owner or manager role
TASK_PATTERNS.UPLOAD_ATTACHMENT: create TaskAttachment record (file already stored by gateway/S3)
TASK_PATTERNS.GET_HISTORY: return TaskHistory ordered by changedAt DESC
TASK_PATTERNS.ADD_DEPENDENCY: BFS check for circular deps before insert, then insert
TASK_PATTERNS.DELETE_DEPENDENCY: delete by depId

NATS Events emitted (all from spec section 6.3):
task.created, task.assigned, task.started, task.completed, task.in_review,
task.rejected, task.reopened, task.cancelled, task.comment_added
```

---

### TASK 13 — time-svc: Work Sessions & Task Timers

```
Build the complete time-svc in apps/time-svc/src/. Port 3005. Database: rwptms_time.

ENTITIES:
WorkSession: id, userId(FK), organizationId(FK), status(WorkSessionStatus), checkedInAt(timestamptz),
  checkedOutAt(timestamptz nullable), totalSecs(int nullable), activeSecs(int nullable),
  idleSecs(int nullable), productivityPct(decimal nullable), date(date NOT NULL),
  ipAddress, agentVersion — UNIQUE(userId, date)

WorkSessionBreak: id, workSessionId(FK), breakType(BreakType), startedAt, endedAt nullable, durationSecs nullable
TaskSession: id, taskId(FK), userId(FK), status(SessionStatus), startedAt, pausedAt nullable, endedAt nullable, durationSecs nullable, notes

SERVICES:
timezone.service.ts: todayInTz(timezone): returns today's date string in user's timezone (use luxon)
session-metrics.service.ts:
  computeProductivityPct(activeSecs, idleSecs, breakSecs): activeSecs / (activeSecs + idleSecs) * 100
  sumBreakDuration(workSessionId): sum all completed breaks' durationSecs
  computeTaskSessionDuration(taskSessionId): handle multiple pause/resume cycles

CONTROLLER @MessagePattern handlers:
TIME_PATTERNS.CHECKIN (spec section 7.2 EXACTLY):
  1. Compute today's date in user's timezone
  2. Check no active session: SELECT WHERE userId=X AND date=today → throw ACTIVE_SESSION_EXISTS
  3. Create WorkSession {userId, orgId, status:'active', checkedInAt:new Date(), date}
  4. Emit employee.checked_in {userId, orgId, sessionId}
  5. Return session

TIME_PATTERNS.CHECKOUT:
  1. Find active session today
  2. Set checkedOutAt = now(), status = 'completed'
  3. Compute totalSecs = checkedOutAt - checkedInAt
  4. Call agent-svc to get activeSecs/idleSecs for session
  5. Compute productivityPct = activeSecs / (totalSecs - totalBreakSecs) * 100
  6. Update session with all metrics
  7. Close any open TaskSession: emit time.close_open_sessions
  8. Emit employee.checked_out {userId, orgId, metrics}

TIME_PATTERNS.BREAK_START: find active session → update status='on_break' → create WorkSessionBreak → emit employee.status
TIME_PATTERNS.BREAK_END: find open break → set endedAt, compute durationSecs → update session status='active' → emit employee.status

TIME_PATTERNS.START_TASK_TIMER:
  1. Assert work session is active (not on_break, not completed)
  2. Check for existing active TaskSession for user → if found, pause it first
  3. Create TaskSession {taskId, userId, status:'active', startedAt:new Date()}
  4. Emit to ws-gateway

TIME_PATTERNS.PAUSE_TASK_TIMER: find active TaskSession → set pausedAt, status='paused'
TIME_PATTERNS.RESUME_TASK_TIMER: find paused TaskSession → set status='active', clear pausedAt, new startedAt
TIME_PATTERNS.STOP_TASK_TIMER: close session → compute totalDurationSecs (sum segments) → emit time.task_session_ended
TIME_PATTERNS.VALIDATE_SESSION: return {active:bool, sessionId, userId, orgId}
TIME_PATTERNS.CORRECT_SESSION: manager only, update times, recompute metrics, emit audit event
TIME_PATTERNS.GET_TIMELINE: return work session + all task sessions + break periods in chronological order

@EventPattern('task.completed') + @EventPattern('task.cancelled'): close any open TaskSession for taskId
```

---

### TASK 14 — agent-svc: Activity Ingestion & Heartbeat

```
Build the complete agent-svc in apps/agent-svc/src/. Port 3006. Database: rwptms_agent.

ENTITIES:
ActivityLog: id, userId(FK), workSessionId(FK nullable), organizationId(FK), appName, windowTitle nullable,
  activityType(ActivityType), appCategory(AppCategory default uncategorized), startedAt, endedAt nullable,
  durationSecs nullable, recordedAt
  UNIQUE(userId, appName, startedAt) — deduplication key

AppClassification: id, organizationId(FK nullable — null=global), appName, category(AppCategory),
  isGlobal(bool), createdBy(FK nullable), createdAt, updatedAt
  UNIQUE(organizationId, appName)

AgentInstallation: id, userId(FK), organizationId(FK), platform(varchar, CHECK in windows|macos|linux),
  agentVersion, hostname, firstSeenAt, lastSeenAt, isActive(bool)

SERVICES:
classifier.service.ts:
  classifyApp(orgId, appName): Redis cache first with key 'appcat:{orgId}:{appName}' TTL 3600s
    → Cache miss: query WHERE (organizationId=orgId OR isGlobal=true) ORDER BY isGlobal ASC LIMIT 1
    → Return category (org-level overrides global)
  classifyBatch(records[], orgId): batch classify all unique app names, update records in-place
  invalidateOrgCache(orgId): DEL all 'appcat:{orgId}:*' keys

activity.service.ts:
  sanitizeWindowTitle(title): regex replace sensitive patterns:
    /password|token|secret|api.?key/gi → '[REDACTED]'
    /\b\d{16}\b/g → '[CARD]' (credit card numbers)
    Return cleaned string or null if entirely sensitive

CONTROLLER @MessagePattern handlers:
AGENT_PATTERNS.REGISTER: upsert AgentInstallation (find by userId+hostname, update or insert)
AGENT_PATTERNS.GET_CONFIG: check Redis 'policy:{orgId}' (5min TTL) → if miss call admin-svc → return config
AGENT_PATTERNS.SESSION_SYNC: call time-svc VALIDATE_SESSION, return current server state
AGENT_PATTERNS.ACTIVITY_BATCH (spec section 8.2 EXACTLY):
  1. Call time-svc TIME_PATTERNS.VALIDATE_SESSION → throw SESSION_NOT_ACTIVE if not active
  2. Filter records: remove those missing required fields or with invalid timestamps
  3. Sanitize all window_title fields
  4. classifyBatch() for all unique appNames
  5. Bulk insert with .orIgnore() on UNIQUE(userId, appName, startedAt)
  6. Emit session.metrics.update to time-svc
  7. Return { accepted, rejected }

AGENT_PATTERNS.HEARTBEAT (spec section 8.3 EXACTLY):
  1. Redis SETEX 'heartbeat:{userId}' 60 seconds { app, status, ts:Date.now() }
  2. Emit employee.status { userId, orgId, status, currentApp }
  3. Return { ok: true }

AGENT_PATTERNS.LIST_ACTIVITY: paginated with filters (userId, dateRange, appName, category)
AGENT_PATTERNS.GET_TODAY_ACTIVITY: return all logs for userId today, grouped by hour
AGENT_PATTERNS.GET_APP_USAGE: aggregate totalSecs per appName for userId in dateRange, sorted DESC
AGENT_PATTERNS.LIST_CLASSIFICATIONS: merge global + org rules (org-level takes precedence)
AGENT_PATTERNS.CREATE_CLASSIFICATION: upsert rule, invalidate Redis cache for org
AGENT_PATTERNS.UPDATE_CLASSIFICATION: update, invalidate cache
AGENT_PATTERNS.DELETE_CLASSIFICATION: delete, invalidate cache
```

---

### TASK 15 — screenshot-svc: Upload, Compression & Signed URLs

```
Build the complete screenshot-svc in apps/screenshot-svc/src/. Port 3007. Database: rwptms_screenshots.

ENTITIES:
Screenshot: id, userId(FK), workSessionId(FK nullable), organizationId(FK),
  status(ScreenshotStatus default 'pending'), storagePath(varchar nullable), fileSize(bigint nullable),
  thumbnailPath(varchar nullable), checksum(varchar 64 — SHA-256 hex), capturedAt(timestamptz),
  uploadedAt(timestamptz nullable), retentionDays(int default 30), expiresAt(timestamptz nullable)

SERVICES:
storage.service.ts:
  uploadToS3(buffer, path, metadata): upload to MinIO/S3 with SSE-S3 encryption
  deleteFromS3(storagePath): delete file from storage bucket
  generateSignedUrl(storagePath, userId, ttlSeconds=300):
    Compute: HMAC-SHA256(SCREENSHOT_SIGNING_KEY, JSON.stringify({path, userId, exp:Date.now()+ttl*1000}))
    Return: /api/v1/screenshots/serve?path={encoded}&sig={hmac}&exp={timestamp}&uid={userId}
  Support both MinIO (S3_ENDPOINT set) and AWS S3 (no endpoint) via S3Client config

image.service.ts:
  validateMagicBytes(buffer): check bytes[0..3] for PNG [0x89,0x50,0x4E,0x47] or JPEG [0xFF,0xD8,0xFF]
  compressToWebP(buffer, quality=75): sharp(buffer).webp({quality}).toBuffer()
  generateThumbnail(buffer, quality=50): sharp(buffer).resize(320,180,{fit:'cover'}).webp({quality}).toBuffer()

CONTROLLER @MessagePattern handlers:
'screenshot.upload' (9-step pipeline from spec section 9.1):
  1. Validate session: call TIME_PATTERNS.VALIDATE_SESSION → throw if not active
  2. Check policy: call AGENT_PATTERNS.GET_CONFIG → throw SCREENSHOTS_DISABLED if not enabled
  3. Check interval: query last screenshot for user → compute next_allowed_at → throw SCREENSHOT_INTERVAL if too early
  4. Validate magic bytes → throw INVALID_FILE_TYPE
  5. Compute SHA-256 of received buffer → compare with client checksum → throw INVALID_CHECKSUM if mismatch
  6. Compress to WebP quality=75
  7. Generate 320x180 thumbnail WebP quality=50
  8. Upload both to S3: path screenshots/{orgId}/{userId}/{dateStr}/{uuid}.webp
  9. Insert Screenshot record with status='uploaded', expiresAt = capturedAt + retentionDays * 24h
  Emit screenshot.uploaded event (non-blocking)

'screenshot.get': verify requester is manager in same org OR (employee + employeesCanViewOwn=true)
  → return metadata + generateSignedUrl(path, requesterId, 300)

'screenshot.list': paginated, filtered by orgId + optional userId + dateRange
  → return metadata only (NO signed URLs in list response)

'screenshot.thumbnail': same auth check → return thumbnail signed URL

'screenshot.delete': set status='deleted' → deleteFromS3 full + thumbnail → keep DB record

Scheduled job: @Cron('0 2 * * *') enforceRetentionPolicy():
  SELECT WHERE expiresAt < now() AND status != 'deleted'
  Delete from S3, update status='deleted'
```

---

### TASK 16 — report-svc: Analytics, KPI Alerts & Exports

```
Build the complete report-svc in apps/report-svc/src/. Port 3008. Database: rwptms_reports.

ENTITIES:
ProductivityReport: id, userId(FK), organizationId(FK), reportDate(date), period(ReportPeriod),
  totalWorkSecs, activeSecs, idleSecs, productivityPct, tasksStarted, tasksCompleted, tasksOverdue,
  estimatedHours, actualHours, efficiencyPct, topApp, productiveAppPct, distractingAppPct, generatedAt
  UNIQUE(userId, reportDate)

AppUsageSummary: id, userId(FK), reportDate(date), appName, appCategory, totalSecs, pctOfDay, generatedAt
  UNIQUE(userId, reportDate, appName)

KpiThreshold: id, organizationId(FK), metricName, warningThreshold, criticalThreshold,
  alertManager(bool), alertEmployee(bool), isActive(bool), createdAt

KpiAlert: id, organizationId(FK), userId(FK), thresholdId(FK), metricName, metricValue,
  severity(varchar CHECK in 'warning'|'critical'), triggeredAt, resolvedAt nullable, isResolved(bool)

ReportExport: id, requestedBy(FK), reportType, format(CHECK in 'pdf'|'csv'), parameters(jsonb),
  status(CHECK in 'pending'|'generating'|'ready'|'failed'), filePath nullable, fileSize nullable,
  generatedAt nullable, expiresAt nullable, createdAt

SERVICES:
report-generator.service.ts:
  computeProductivityPct(activeSecs, idleSecs): activeSecs / (activeSecs + idleSecs) * 100
  computeTaskEfficiency(estimatedHours, actualHours): (estimatedHours / actualHours) * 100 or null
  generateDailyReport(userId, orgId, date):
    1. Fetch WorkSession from time-svc TIME_PATTERNS.GET_SESSIONS
    2. Fetch AppUsage from agent-svc AGENT_PATTERNS.GET_APP_USAGE
    3. Fetch task counts from task-svc TASK_PATTERNS.GET_STATS_FOR_USER
    4. Compute all metrics, upsert ProductivityReport + AppUsageSummaries
    5. Return report

kpi-evaluator.service.ts:
  evaluateKpiThresholds(userId, orgId, report):
    1. Load active KpiThresholds for org
    2. For each threshold compute actual value:
       productivity_pct → report.productivityPct
       idle_pct → (report.idleSecs / report.totalWorkSecs) * 100
       task_overdue_count → report.tasksOverdue
       distracting_app_pct → report.distractingAppPct
    3. Check against critical then warning thresholds
    4. If breach: insert KpiAlert, emit kpi.alert_triggered to notif-svc
    5. Emit kpi:alert to ws-gateway for live dashboard

CONTROLLER @MessagePattern handlers:
REPORT_PATTERNS.GET_MY_REPORT: return productivity_reports + app_usage_summaries for userId, dateRange
REPORT_PATTERNS.GET_USER_REPORT: assert manager in same org, return user's reports
REPORT_PATTERNS.GET_TEAM_REPORT: aggregate all team members for period, include individual breakdown
REPORT_PATTERNS.GET_ORG_REPORT: org-wide aggregates for org_admin
REPORT_PATTERNS.MANAGER_DASHBOARD:
  1. Get all org employees (call user-svc)
  2. For each: GET Redis 'heartbeat:{userId}' (live status) + today's partial report
  3. Return: { userId, name, avatar, status, currentApp, productivityPctToday, tasksCompletedToday, checkinTime }
REPORT_PATTERNS.QUEUE_EXPORT: create ReportExport(status=pending) → add to BullMQ 'report-export' queue → return {exportId}
REPORT_PATTERNS.GET_EXPORT_STATUS: return ReportExport record with downloadUrl if ready
REPORT_PATTERNS.LIST_ALERTS: paginated KpiAlerts for org with filters
REPORT_PATTERNS.CREATE_THRESHOLD / UPDATE_THRESHOLD / DELETE_THRESHOLD: CRUD for KpiThreshold

BullMQ Worker @Process('report-export'):
  1. Set status='generating'
  2. Fetch full report data via other services
  3. If format='pdf': compile HTML template → puppeteer.pdf()
  4. If format='csv': use fast-csv streaming → gzip
  5. Upload to S3 exports bucket, expiresAt = now + 24h
  6. Update ReportExport: status='ready', filePath, fileSize, generatedAt
  7. Emit report.export_ready { userId: requestedBy, exportId }

Scheduled Jobs:
@Cron('50 23 * * *') generateAllDailyReports() — EXACT implementation from spec section 9.2
@Cron('0 1 * * *') detectOverdueTasks() — query tasks where dueDate < today and status != done, emit task.overdue per task
@Cron('0 3 * * *') cleanupExpiredExports() — delete expired export files from S3, update status='deleted'
```

---

### TASK 17 — notif-svc: Notifications, Email & Webhooks

```
Build the complete notif-svc in apps/notif-svc/src/. Port 3009. Database: rwptms_notif.

ENTITIES:
Notification: id, userId(FK), organizationId(FK), type(NotificationType), status(NotificationStatus default unread),
  title, body(text nullable), referenceType(varchar nullable), referenceId(uuid nullable), createdAt, readAt nullable

NotificationPreference: id, userId(unique FK), emailEnabled, inAppEnabled, taskOverdue, taskAssigned,
  kpiBreach, reportReady, dailySummary, updatedAt

Webhook: id, organizationId(FK), name, url(varchar 1000), secret(varchar 255 — AES encrypted),
  events(text[] array), isActive(bool default true), createdBy(FK), createdAt, updatedAt

WebhookDelivery: id, webhookId(FK), event(WebhookEvent), payload(jsonb), httpStatus(int nullable),
  responseBody(text nullable), attemptCount(int default 1), nextRetryAt(timestamptz nullable),
  deliveredAt(timestamptz nullable), createdAt

SERVICES:
email.service.ts (nodemailer + Handlebars templates):
  sendInvitationEmail(to, orgName, inviteUrl, expiryHours)
  sendPasswordResetEmail(to, resetUrl, expiryMinutes)
  sendTaskAssignedEmail(to, taskTitle, projectName, assignerName, taskUrl)
  sendKpiAlertEmail(to, metricName, value, threshold, severity)
  sendDeactivationEmail(to, orgName)
  sendDailySummaryEmail(to, report: ProductivityReport)
Create Handlebars templates in notif-svc/src/templates/ for each email type.

webhook.service.ts:
  deliverWebhook(webhookId, event, payload):
    1. Load webhook (check isActive)
    2. Decrypt HMAC secret: AES-256-GCM decrypt using AES_SECRET from env
    3. Compute X-RWPTMS-Signature: 'sha256=' + HMAC-SHA256(secret, JSON.stringify(payload))
    4. POST to webhook.url with 10s timeout:
       Headers: Content-Type:application/json, X-RWPTMS-Signature, X-RWPTMS-Event:{event}, X-RWPTMS-Delivery:{uuid}
    5. Create WebhookDelivery record with httpStatus + responseBody
    6. On failure: schedule retry with BullMQ exponential backoff:
       attempt 1: immediate | 2: 5min | 3: 30min | 4: 2h | 5: 24h
    7. After 5 failures: set webhook.isActive=false, emit system_alert notification to org admin

CONTROLLER:
@EventPattern subscriptions (fire-and-forget, consumed from other services):
  'user.invited': check preferences → send invitation email
  'user.deactivated': send deactivation email
  'task.created': check assignee preferences → create in-app notification + send email
  'task.comment_added': notify assignee + task watchers
  'kpi.alert_triggered': create notification for manager, send email if preference enabled
  'report.export_ready': create notification for requestedBy
  'task.overdue': create notification for task assignee and manager

After creating any notification: emit 'notification.created' → ws-gateway broadcasts to user:{userId}

Also listen to webhook-triggering events and call deliverWebhook() for matching org webhooks:
  task_created, task_updated, task_completed, session_started, session_ended, report_ready, kpi_breach

@MessagePattern handlers for HTTP endpoints:
LIST, MARK_READ, MARK_ALL_READ, DISMISS, GET_PREFERENCES, UPDATE_PREFERENCES,
LIST_WEBHOOKS, CREATE_WEBHOOK (encrypt secret before save), UPDATE_WEBHOOK, DELETE_WEBHOOK,
TEST_WEBHOOK (send test payload), LIST_DELIVERIES, RETRY_DELIVERY (re-queue in BullMQ)
```

---

### TASK 18 — admin-svc: Audit Logs, Monitoring Policy & Super Admin

```
Build the complete admin-svc in apps/admin-svc/src/. Port 3010. Database: rwptms_admin.

ENTITIES:
AuditLog: id, organizationId(FK), userId(FK nullable — null for system actions), action(AuditAction),
  resourceType(varchar 100), resourceId(uuid nullable), oldValues(jsonb nullable), newValues(jsonb nullable),
  ipAddress(varchar 45 nullable), userAgent(text nullable), performedAt(timestamptz default now())
  IMPORTANT: This table is APPEND-ONLY. No UPDATE or DELETE ever.
  No updatedAt column.

MonitoringPolicy: id, organizationId(unique FK), screenshotsEnabled(bool default false),
  screenshotIntervalMins(int default 10, CHECK 1-60), screenshotRetentionDays(int default 30, CHECK 7-365),
  idleThresholdMins(int default 5, CHECK 1-30), trackWindowTitles(bool default true),
  employeesCanViewOwn(bool default true), policyVersion(int default 1), policyAcknowledgedAt nullable,
  createdAt, updatedAt

PolicyAcknowledgement: id, userId(FK), organizationId(FK), policyVersion(int), acknowledgedAt, ipAddress
  UNIQUE(userId, organizationId)

SystemSetting: id, key(unique varchar 200), value(text), description, updatedBy(FK nullable), updatedAt

AgentVersion: id, version(unique), platform(CHECK windows|macos|linux|all), releaseNotes, downloadUrl, checksum, isMandatory(bool), releasedAt

SERVICES:
audit.service.ts:
  createLog(dto): INSERT into audit_logs — never update
  redactSensitiveFields(jsonb): remove keys: password_hash, mfa_secret, token_hash, access_token, refresh_token, secret
  queryLogs(filters, pagination): filtered query with redaction applied to oldValues/newValues in response

policy.service.ts:
  getPolicy(orgId): return MonitoringPolicy or create default if first time
  updatePolicy(orgId, dto):
    1. Validate all fields in range
    2. If screenshotsEnabled turning ON: verify org plan supports screenshots
    3. Load current policy for diff
    4. Increment policyVersion
    5. Save policy
    6. Emit policy.updated { orgId, newPolicy, policyVersion }
    7. DELETE all PolicyAcknowledgements for orgId (require re-acknowledgement)
    8. Call createLog() with action=config_change, oldValues/newValues (redacted)

CONTROLLER @EventPattern handlers:
'audit.log' (fire-and-forget from AuditInterceptor): INSERT AuditLog record, NEVER block

@MessagePattern handlers:
ADMIN_PATTERNS.GET_POLICY: return policy for orgId (assert org_admin role)
ADMIN_PATTERNS.UPDATE_POLICY: full 8-step flow above
ADMIN_PATTERNS.LIST_POLICY_ACKNOWLEDGEMENTS: paginated list for orgId
ADMIN_PATTERNS.LIST_AUDIT_LOGS: paginated with filters, redact sensitive fields
ADMIN_PATTERNS.GET_AUDIT_LOG: single record with redaction
ADMIN_PATTERNS.LIST_AGENT_INSTALLATIONS: return all for org with lastSeenAt, agentVersion
ADMIN_PATTERNS.DEREGISTER_AGENT: set isActive=false, emit agent.deregistered to ws-gateway

Super admin patterns (assert role === super_admin in handler, throw FORBIDDEN if not):
ADMIN_PATTERNS.LIST_ORGS: paginated list of all organizations across platform
ADMIN_PATTERNS.UPDATE_ORG_PLAN: update plan, maxUsers — emit org.plan_changed
ADMIN_PATTERNS.SYSTEM_STATS: return { totalOrgs, totalUsers, activeSessionsNow, uptime }
ADMIN_PATTERNS.PUBLISH_AGENT_VERSION: create AgentVersion record
```

---

### TASK 19 — ws-gateway: Real-Time WebSocket Gateway

```
Build the complete ws-gateway in apps/ws-gateway/src/. Port 3011. No database — Redis only.

ARCHITECTURE: Hybrid app — NATS microservice subscriber + HTTP/WebSocket server.
Subscribes to events from ALL other services via NATS @EventPattern.
Broadcasts to correct Socket.io rooms without any DB queries.

FILE 1: apps/ws-gateway/src/main.ts
const app = await NestFactory.create(AppModule);
app.connectMicroservice({ transport: Transport.NATS, options: { servers: [NATS_URL] } });
const httpServer = app.getHttpServer();
await app.startAllMicroservices();
await app.listen(3011);

FILE 2: apps/ws-gateway/src/events.gateway.ts
@WebSocketGateway({ cors: { origin: '*' }, namespace: '/' })
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {

  handleConnection(client: Socket):
  1. Extract: const token = client.handshake.auth?.token
  2. If no token: client.emit('error',{code:'UNAUTHORIZED'}) + client.disconnect()
  3. Call auth-svc: send(AUTH_PATTERNS.VALIDATE_TOKEN, {token}) → get {userId,orgId,role}
  4. On error: client.emit('error',{code:'UNAUTHORIZED'}) + client.disconnect()
  5. Store: client.data = { userId, orgId, role }
  6. Join rooms: client.join(`org:${orgId}`) + client.join(`user:${userId}`)
  7. If role >= manager: client.join(`manager:${userId}`)
  8. Redis SETEX `socket:${userId}` 90 client.id
  9. Log: logger.log(`User ${userId} connected`)

  handleDisconnect(client: Socket):
  1. If client.data?.userId: Redis DEL `socket:${client.data.userId}`

FILE 3: apps/ws-gateway/src/events.controller.ts
@Controller() with ALL @EventPattern handlers from spec section 10.2:

@EventPattern('employee.checked_in')
  this.server.to(`org:${event.orgId}`).emit('employee:checkin', event)

@EventPattern('employee.checked_out')
  this.server.to(`org:${event.orgId}`).emit('employee:checkout', event)

@EventPattern('employee.status')
  this.server.to(`org:${event.orgId}`).emit('employee:status', {
    userId: event.userId, status: event.status, currentApp: event.currentApp, ts: Date.now()
  })

@EventPattern('task.status_changed')
  this.server.to(`project:${event.projectId}`).emit('task:status_changed', event)

@EventPattern('task.comment_added')
  this.server.to(`project:${event.projectId}`).emit('task:comment_added', event)

@EventPattern('task.assigned')
  this.server.to(`user:${event.assigneeId}`).emit('task:assigned', event)

@EventPattern('kpi.alert_triggered')
  this.server.to(`manager:${event.managerId}`).emit('kpi:alert', event)

@EventPattern('report.export_ready')
  this.server.to(`user:${event.userId}`).emit('report:export_ready', event)

@EventPattern('notification.created')
  this.server.to(`user:${event.userId}`).emit('notification:new', event.notification)

@EventPattern('policy.updated')
  this.server.to(`org:${event.orgId}`).emit('policy:updated', event.newPolicy)

@EventPattern('agent.deregistered')
  Find socket id from Redis: GET `socket:${event.userId}` → force disconnect that socket

FILE 4: Additional ws-gateway features:
- Server-side ping every 30s: setInterval → emit 'ping' to all sockets
- Client must respond 'pong' within 10s or get disconnected
- On task.created: join creator and assignee to `project:{projectId}` room if not already
- HTTP endpoint POST /rooms/join (internal, no auth): { userId, projectId } → 
  Get socket id from Redis → server.in(socketId).socketsJoin(`project:${projectId}`)
```

---

## PHASE 4 — CROSS-CUTTING CONCERNS

---

### TASK 20 — Database Migrations & TypeORM Config

```
Set up TypeORM DataSource and migrations for all 10 service databases.

For EACH service (auth-svc, user-svc, project-svc, task-svc, time-svc, agent-svc, screenshot-svc, report-svc, notif-svc, admin-svc):

1. Create apps/{service}/src/database/typeorm.config.ts:
   export default new DataSource({
     type: 'postgres',
     host: process.env.DB_HOST || 'localhost',
     port: +process.env.DB_PORT || 5432,
     username: process.env.DB_USER || 'postgres',
     password: process.env.DB_PASS || 'postgres',
     database: process.env.DB_NAME,
     entities: [__dirname + '/../entities/*.entity{.ts,.js}'],
     migrations: [__dirname + '/migrations/*{.ts,.js}'],
     synchronize: false,   // NEVER true in any environment
     logging: process.env.NODE_ENV !== 'production',
   });

2. Add to each service's package.json:
   "migration:generate": "typeorm-ts-node-commonjs migration:generate -d src/database/typeorm.config.ts",
   "migration:run": "typeorm-ts-node-commonjs migration:run -d src/database/typeorm.config.ts",
   "migration:revert": "typeorm-ts-node-commonjs migration:revert -d src/database/typeorm.config.ts"

3. Generate initial migration for each service.

4. Create scripts/run-all-migrations.sh:
   Runs migrations in dependency order:
   auth-svc → user-svc → project-svc → task-svc → time-svc → agent-svc → screenshot-svc → report-svc → notif-svc → admin-svc

5. Create apps/admin-svc/src/database/seed.ts:
   - Seed 65 default app classifications (productive: VS Code, Figma, Excel, Slack, Zoom etc.
                                         neutral: Chrome, Firefox, Explorer
                                         distracting: YouTube, Netflix, Facebook, Steam etc.)
   - Seed 9 default system settings (maintenance_mode, max_screenshot_size_mb, etc.)
   - Seed one super_admin user from env SUPER_ADMIN_EMAIL + SUPER_ADMIN_PASSWORD

6. TypeOrmModule.forRootAsync in each service module:
   useFactory: (config: ConfigService) => ({
     type: 'postgres',
     host: config.get('DB_HOST'), port: config.get<number>('DB_PORT'),
     username: config.get('DB_USER'), password: config.get('DB_PASS'), database: config.get('DB_NAME'),
     entities: [...entity classes...], migrations: [...],
     migrationsRun: false, synchronize: false,
     ssl: config.get('NODE_ENV') === 'production' ? { rejectUnauthorized: false } : false,
   })
```

---

### TASK 21 — Environment Configuration & Secrets

```
Create the complete environment configuration system.

FILE 1: .env.example (comprehensive, all services)
Organize into sections:

# SHARED
NODE_ENV=development
NATS_URL=nats://localhost:4222

# JWT (RS256 — generate with: openssl genrsa -out private.pem 2048 && openssl rsa -in private.pem -pubout -out public.pem)
JWT_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"
JWT_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
JWT_INVITE_SECRET=min-32-character-secret-string-here
MFA_TOKEN_SECRET=min-32-character-secret-string-here

# ENCRYPTION
AES_SECRET=64-char-hex-string-for-aes-256-gcm

# REDIS
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# DATABASES (repeat for each service)
AUTH_DB_HOST=localhost
AUTH_DB_PORT=5433
AUTH_DB_USER=postgres
AUTH_DB_PASS=postgres
AUTH_DB_NAME=rwptms_auth
# ... USER_DB_*, PROJECT_DB_*, TASK_DB_*, TIME_DB_*, AGENT_DB_*, SCREENSHOT_DB_*, REPORT_DB_*, NOTIF_DB_*, ADMIN_DB_*

# STORAGE (MinIO / AWS S3)
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin
S3_BUCKET_SCREENSHOTS=rwptms-screenshots
S3_BUCKET_EXPORTS=rwptms-exports
SCREENSHOT_SIGNING_KEY=32-char-signing-secret

# EMAIL
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@rwptms.local
FRONTEND_URL=http://localhost:5173

# GATEWAY
GATEWAY_PORT=3000
CORS_ORIGINS=http://localhost:5173,http://localhost:3000

# SUPER ADMIN SEED
SUPER_ADMIN_EMAIL=admin@rwptms.com
SUPER_ADMIN_PASSWORD=ChangeMe123!

FILE 2: scripts/generate-rsa-keys.sh
#!/bin/bash
set -e
openssl genrsa -out rsa_private.pem 2048
openssl rsa -in rsa_private.pem -pubout -out rsa_public.pem
echo "Add to .env:"
echo "JWT_PRIVATE_KEY=\"$(cat rsa_private.pem | awk '{printf "%s\\n", $0}')\""
echo "JWT_PUBLIC_KEY=\"$(cat rsa_public.pem | awk '{printf "%s\\n", $0}')\""
rm rsa_private.pem rsa_public.pem

FILE 3: libs/shared/src/config/env-validator.ts
Use @hapi/joi to validate all required env vars at startup.
Each service calls validateEnv(envVars, schema) in its main.ts before anything else.
If validation fails: log clear error message and process.exit(1).

FILE 4: apps/{each-service}/src/config/configuration.ts
Each service exports its own config:
export default () => ({
  port: parseInt(process.env.SERVICE_PORT, 10) || defaultPort,
  nats: { url: process.env.NATS_URL },
  database: { host, port, user, pass, name },
  redis: { host: process.env.REDIS_HOST, port: parseInt(process.env.REDIS_PORT), password: process.env.REDIS_PASSWORD },
  // service-specific config
});
```

---

### TASK 22 — Testing Suite

```
Set up testing infrastructure and write tests for the most critical paths.

Setup:
pnpm add -D jest @nestjs/testing supertest @types/supertest
pnpm add -D @testcontainers/postgresql (for integration tests)
Configure jest.config.js for monorepo: separate project per app, shared setup file.

FILE 1: auth-svc Unit Tests — apps/auth-svc/src/__tests__/auth.service.spec.ts

describe('AuthService.login') tests:
- should return JWT pair for valid active user
- should return {status:mfa_required} when user has MFA enabled
- should throw UNAUTHORIZED for wrong password with generic message (no email enumeration)
- should throw UNAUTHORIZED for non-existent email with identical response time
- should throw ACCOUNT_SUSPENDED for suspended user
- should increment failed attempts counter in Redis on each failure
- should apply 200ms * attempts delay after 3rd failure
- should lock account and set lockedUntil after 10 failures
- should clear failed attempts counter on successful login

describe('TokenService') tests:
- should generate RS256 access token with correct claims (sub, org, role, jti)
- should generate access token expiring in ~15 minutes
- should store hashed refresh token in DB on generate
- should revoke old refresh token on rotation
- should detect reuse attack: second use of already-revoked token triggers revokeAll
- should blacklist jti in Redis on logout
- should return REFRESH_TOKEN_INVALID for expired token

describe('MfaService') tests:
- should generate valid base32 TOTP secret
- should return otpauth URI with correct format
- should verify valid TOTP code
- should reject invalid TOTP code
- should accept code from previous/next window (±1 tolerance)
- should generate 8 unique backup codes

FILE 2: task-svc Unit Tests — apps/task-svc/src/__tests__/state-machine.spec.ts

describe('TaskStateMachine.validateTransition') tests:
- should allow todo → in_progress for any member
- should allow in_progress → review for assignee
- should deny in_progress → review for non-assignee employee
- should allow in_progress → done for manager only
- should deny in_progress → done for employee
- should throw INVALID_STATE_TRANSITION for todo → done (invalid)
- should throw INVALID_STATE_TRANSITION for cancelled → any (terminal)
- should allow any → cancelled for manager
- should deny any → cancelled for employee
- should throw FORBIDDEN for manager-only transition attempted by employee

FILE 3: time-svc Unit Tests — apps/time-svc/src/__tests__/session.spec.ts

describe('TimeService') tests:
- should create work session on checkin
- should throw ACTIVE_SESSION_EXISTS on duplicate checkin same day
- should correctly compute productivity: 5h active / 8h total - 1h break = 71.4%
- should handle timezone-aware date calculation (user in UTC+4)
- should auto-pause existing task session when starting new one
- should sum multiple pause/resume cycles for task total duration

FILE 4: Create test utilities in libs/shared/src/testing/
- createMockUser(overrides?: Partial<IUser>): IUser
- createMockJwt(payload?: Partial<IJwtPayload>): string (signed with test key)
- MockNatsClient: { send: jest.fn().mockReturnValue(of({})), emit: jest.fn() }
- MockRedisClient: { get: jest.fn(), setex: jest.fn(), del: jest.fn(), exists: jest.fn() }
- createMockOrg(overrides?): IOrg

FILE 5: Gateway E2E Tests — apps/gateway/test/auth.e2e-spec.ts
Using supertest with NestJS testing module:
- POST /api/v1/auth/login with valid credentials → 200 with access_token and refresh_token
- POST /api/v1/auth/login with wrong password → 401 UNAUTHORIZED
- POST /api/v1/auth/login with suspended user → 403 ACCOUNT_SUSPENDED
- POST /api/v1/auth/login 11 times → 429 RATE_LIMIT_EXCEEDED
- GET /api/v1/auth/me without token → 401
- GET /api/v1/auth/me with valid token → 200 with user data
- GET /api/v1/auth/me with expired token → 401 TOKEN_EXPIRED
```

---

### TASK 23 — Logging, Health Checks & Graceful Shutdown

```
Add production-grade logging and observability to every service.

FILE 1: Structured Logging (every service)
pnpm add pino pino-pretty nestjs-pino pino-http

In every service main.ts:
const app = await NestFactory.create(AppModule, { bufferLogs: true });
app.useLogger(app.get(Logger));

Create libs/shared/src/logging/logger.config.ts:
- Development: pino-pretty with colorized, human-readable output
- Production: JSON structured logs with fields: {level, time, requestId, userId, orgId, service, msg}
- Never log: password, passwordHash, mfaSecret, token, refreshToken, secret, authorization header

Log in every gateway request (RequestIdInterceptor):
  { requestId, userId, orgId, method, path, statusCode, durationMs, ip }

Log in every NATS handler (add logging to base controller):
  { requestId, pattern, userId, orgId, durationMs, success }

FILE 2: Health Checks (every service)
pnpm add @nestjs/terminus

Add HealthModule to each service with GET /health:
- auth-svc: PostgreSQL + Redis connection check
- user/project/task/time/agent/screenshot/report/notif/admin-svc: PostgreSQL check
- gateway: NATS connectivity check + Redis check + ping each downstream service

Gateway aggregated health at GET /health/full:
  For each service: send health.check NATS message → collect status
  Return: { status: 'ok'|'degraded'|'down', services: { auth: ok, user: ok, ... }, timestamp }

FILE 3: Graceful Shutdown (every service)
In main.ts:
  app.enableShutdownHooks();
  process.on('SIGTERM', async () => {
    logger.log('SIGTERM received, shutting down gracefully');
    await app.close();
    process.exit(0);
  });

Shutdown order:
1. Stop accepting new HTTP connections
2. Drain in-flight NATS messages (wait up to 30s)
3. Close BullMQ workers (finish current jobs, don't accept new)
4. Close database connections
5. Close Redis connection
6. Exit

FILE 4: Request Context Propagation
Ensure requestId flows through all NATS calls:
In every handler that forwards to another service, include requestId in payload:
  this.taskClient.send(pattern, { ...dto, requestId: payload.requestId })
Each service logs the received requestId.
This enables full distributed trace: gateway log ↔ service log ↔ sub-service log via shared requestId.
```

---

### TASK 24 — Swagger, README & Dev Scripts

```
Finalize documentation and developer experience.

FILE 1: Full Swagger Setup in Gateway (apps/gateway/src/main.ts)
const config = new DocumentBuilder()
  .setTitle('RWPTMS API — NestJS Microservices')
  .setDescription('Remote Workforce Productivity & Task Management System v3.0\n\n11 microservices behind a single API Gateway.')
  .setVersion('3.0.0')
  .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'RS256 JWT access token' }, 'access-token')
  .addTag('Auth', 'Login, registration, MFA, token lifecycle')
  .addTag('Users', 'User profiles, organizations, teams')
  .addTag('Projects', 'Project management, Kanban boards')
  .addTag('Tasks', 'Task lifecycle, state machine, comments')
  .addTag('Time', 'Work sessions, task timers, breaks')
  .addTag('Agent', 'Desktop agent, activity monitoring, heartbeat')
  .addTag('Screenshots', 'Screenshot capture and retrieval')
  .addTag('Reports', 'Productivity analytics, KPI alerts, exports')
  .addTag('Notifications', 'In-app notifications, webhooks')
  .addTag('Admin', 'Monitoring policy, audit logs, super admin')
  .build();

Add to EVERY controller method: @ApiTags, @ApiOperation({ summary }), @ApiResponse({ status, description }), @ApiBearerAuth('access-token')

FILE 2: Root README.md
# RWPTMS — Remote Workforce Productivity & Task Management System

## Tech Stack
NestJS v10 | Node.js v20 | TypeScript | PostgreSQL 16 (per-service) | Redis 7 | NATS v2 | Socket.io | BullMQ | JWT RS256 | MinIO

## Architecture
11 NestJS microservices + API Gateway + WebSocket Gateway
Diagram: (Mermaid flowchart of service communication)

## Port Map
| Service | Port | Database |
|---|---|---|
| gateway | 3000 | — |
| auth-svc | 3001 | rwptms_auth (pg 5433) |
| user-svc | 3002 | rwptms_users (pg 5434) |
| project-svc | 3003 | rwptms_projects (pg 5435) |
| task-svc | 3004 | rwptms_tasks (pg 5436) |
| time-svc | 3005 | rwptms_time (pg 5437) |
| agent-svc | 3006 | rwptms_agent (pg 5438) |
| screenshot-svc | 3007 | rwptms_screenshots (pg 5439) |
| report-svc | 3008 | rwptms_reports (pg 5440) |
| notif-svc | 3009 | rwptms_notif (pg 5441) |
| admin-svc | 3010 | rwptms_admin (pg 5442) |
| ws-gateway | 3011 | — (Redis only) |
| NATS | 4222 | — |
| Redis | 6379 | — |
| MinIO | 9000/9001 | — |
| MailHog | 8025 | — |

## Quick Start
  git clone <repo>
  cd rwptms
  cp .env.example .env
  ./scripts/generate-rsa-keys.sh   # generates RSA key pair, add output to .env
  make up                          # start all infrastructure containers
  ./scripts/run-all-migrations.sh  # run all DB migrations + seed data
  pnpm run dev                     # start all 12 services in watch mode
  # API docs: http://localhost:3000/api/docs
  # MailHog: http://localhost:8025
  # MinIO: http://localhost:9001

## Running Individual Services
  pnpm run dev:gateway
  pnpm run dev:auth
  # etc.

## Testing
  pnpm run test           # all unit tests
  pnpm run test:cov       # with coverage report
  pnpm run test:e2e       # e2e tests (requires Docker infrastructure)

FILE 3: .cursorrules (root — Cursor AI coding rules for this project)
Create .cursorrules:
  - Use strict TypeScript throughout, no 'any' types
  - All DTOs must use class-validator decorators
  - Never use TypeORM synchronize:true
  - Never log: password, passwordHash, mfaSecret, tokenHash, accessToken, refreshToken
  - All microservice handlers must throw RpcException (never HttpException)
  - Every DB query must be scoped to organizationId — never return cross-org data
  - Use firstValueFrom() for NATS request/response, client.emit() for fire-and-forget
  - Always wrap firstValueFrom() in try/catch and rethrow as RpcException
  - All NATS payloads must include userId and orgId
  - Always validate user belongs to org before any data access (assertSameOrg)
  - Screenshot signing keys must never be logged or included in error responses

FILE 4: Root package.json scripts (complete)
  dev: concurrently all 12 services with --kill-others-on-fail
  build: nest build for all apps
  test / test:watch / test:cov / test:e2e
  lint: eslint with --fix
  migrate: ./scripts/run-all-migrations.sh
  format: prettier --write

FILE 5: pnpm-workspace.yaml
packages:
  - 'apps/*'
  - 'libs/*'
```

---

## TASK ORDER & DEPENDENCY MAP

```
PHASE 1 — FOUNDATION (complete in order, each depends on previous)
  Task 01: Monorepo init
  Task 02: Docker infrastructure
  Task 03: Shared enums, interfaces, constants
  Task 04: Shared guards, decorators, filters

PHASE 2 — GATEWAY (complete in order after Phase 1)
  Task 05: Gateway core + JWT security
  Task 06: Auth + User controllers
  Task 07: Project + Task + Time controllers
  Task 08: Agent + Screenshot + Report + Notif + Admin controllers

PHASE 3 — MICROSERVICES (can be done in parallel after Phase 1+2)
  Task 09: auth-svc   (no service dependencies)
  Task 10: user-svc   (depends on auth-svc events)
  Task 11: project-svc (depends on user-svc events)
  Task 12: task-svc   (depends on project-svc)
  Task 13: time-svc   (depends on task-svc events)
  Task 14: agent-svc  (depends on time-svc)
  Task 15: screenshot-svc (depends on agent-svc + time-svc)
  Task 16: report-svc (depends on all data services)
  Task 17: notif-svc  (depends on all event emitters)
  Task 18: admin-svc  (depends on all services for audit events)
  Task 19: ws-gateway (depends on all event emitters)

PHASE 4 — POLISH (after Phase 3)
  Task 20: Migrations
  Task 21: Environment config
  Task 22: Tests
  Task 23: Logging + Health
  Task 24: Docs + Scripts
```


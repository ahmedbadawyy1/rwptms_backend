# RWPTMS — Cursor AI Task Prompts
## Complete Build Guide: Project Setup → Production
### NestJS Microservices | PostgreSQL | NATS | Redis | Socket.io

> **How to use:** Copy each task prompt block into Cursor's AI chat (CMD+L or CMD+K).
> Complete each task fully before moving to the next. Tasks are ordered by dependency.

---

## PHASE 0 — PROJECT SCAFFOLD & MONOREPO SETUP

---

### TASK 0.1 — Initialize NestJS Monorepo

```
You are building RWPTMS (Remote Workforce Productivity & Task Management System).
Initialize a NestJS monorepo using the Nest CLI monorepo mode.

Requirements:
- Run: nest new rwptms --package-manager pnpm
- Convert to monorepo: nest generate app gateway
- Generate all microservice apps:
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
- Generate shared library: nest generate library shared
- Final structure must be:
    rwptms/
      apps/
        gateway/          # port 3000 — API Gateway (HTTP only)
        auth-svc/         # port 3001
        user-svc/         # port 3002
        project-svc/      # port 3003
        task-svc/         # port 3004
        time-svc/         # port 3005
        agent-svc/        # port 3006
        screenshot-svc/   # port 3007
        report-svc/       # port 3008
        notif-svc/        # port 3009
        admin-svc/        # port 3010
        ws-gateway/       # port 3011
      libs/
        shared/
          src/
            guards/
            decorators/
            dto/
            events/
            interfaces/
            constants/
      nest-cli.json
      docker-compose.yml
      pnpm-workspace.yaml

- Install global dependencies for ALL apps:
    pnpm add @nestjs/microservices @nestjs/common @nestjs/core
    pnpm add @nestjs/config @nestjs/typeorm typeorm pg
    pnpm add @nestjs/jwt @nestjs/passport passport passport-jwt
    pnpm add @nestjs/throttler @nestjs/cache-manager
    pnpm add @nestjs/schedule @nestjs/bull bull bullmq
    pnpm add @nestjs/websockets @nestjs/platform-socket.io socket.io
    pnpm add nats class-validator class-transformer
    pnpm add bcrypt uuid ioredis helmet
    pnpm add @types/bcrypt @types/passport-jwt @types/uuid -D
    pnpm add @types/node typescript ts-node -D

- Create nest-cli.json with all 12 projects listed under "projects"
- Each microservice main.ts must use NestFactory.createMicroservice with NATS transport
- Gateway main.ts must use NestFactory.create (HTTP app) on port 3000
- Do not write any business logic yet — only scaffold the structure
```

---

### TASK 0.2 — Docker Compose Infrastructure

```
Create docker-compose.yml for the RWPTMS project with all required infrastructure services.

Requirements:
- File location: rwptms/docker-compose.yml
- Services to include:

  postgres-auth:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_auth, POSTGRES_USER=rwptms, POSTGRES_PASSWORD=rwptms_secret
    ports: 5433:5432
    volumes: postgres_auth_data:/var/lib/postgresql/data

  postgres-users:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_users, POSTGRES_USER=rwptms, POSTGRES_PASSWORD=rwptms_secret
    ports: 5434:5432

  postgres-projects:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_projects
    ports: 5435:5432

  postgres-tasks:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_tasks
    ports: 5436:5432

  postgres-time:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_time
    ports: 5437:5432

  postgres-agent:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_agent
    ports: 5438:5432

  postgres-screenshots:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_screenshots
    ports: 5439:5432

  postgres-reports:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_reports
    ports: 5440:5432

  postgres-notif:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_notif
    ports: 5441:5432

  postgres-admin:
    image: postgres:16-alpine
    environment: POSTGRES_DB=rwptms_admin
    ports: 5442:5432

  nats:
    image: nats:2.10-alpine
    ports: 4222:4222, 8222:8222 (monitoring)
    command: --jetstream --http_port 8222

  redis:
    image: redis:7-alpine
    ports: 6379:6379
    command: redis-server --maxmemory 512mb --maxmemory-policy allkeys-lru

  minio:
    image: minio/minio:latest
    ports: 9000:9000, 9001:9001
    environment: MINIO_ROOT_USER=rwptms, MINIO_ROOT_PASSWORD=rwptms_secret
    command: server /data --console-address ":9001"
    volumes: minio_data:/data

- Add named volumes for all postgres instances, minio
- Add a .env.example file at project root with all required variables:
    NATS_URL=nats://localhost:4222
    REDIS_URL=redis://localhost:6379
    JWT_ACCESS_SECRET=... (RS256 private key path)
    JWT_PUBLIC_KEY=... (RS256 public key path)
    AUTH_DB_URL=postgresql://rwptms:rwptms_secret@localhost:5433/rwptms_auth
    USERS_DB_URL=postgresql://rwptms:rwptms_secret@localhost:5434/rwptms_users
    PROJECTS_DB_URL=...
    TASKS_DB_URL=...
    TIME_DB_URL=...
    AGENT_DB_URL=...
    SCREENSHOTS_DB_URL=...
    REPORTS_DB_URL=...
    NOTIF_DB_URL=...
    ADMIN_DB_URL=...
    MINIO_ENDPOINT=localhost
    MINIO_PORT=9000
    MINIO_ACCESS_KEY=rwptms
    MINIO_SECRET_KEY=rwptms_secret
    MINIO_BUCKET=rwptms-screenshots
    SMTP_HOST=...
    SMTP_PORT=587
    SMTP_USER=...
    SMTP_PASS=...
```

---

### TASK 0.3 — Shared Library: Interfaces, DTOs, Guards, Events

```
Build the complete shared library at libs/shared/src/ for the RWPTMS monorepo.
This library is imported by all microservices and the gateway.

1. Create libs/shared/src/interfaces/index.ts with:

   export interface IJwtPayload {
     sub: string;        // userId
     org: string;        // orgId
     role: UserRole;
     jti: string;        // token id for blacklist
     iat: number;
     exp: number;
   }

   export interface IUser {
     id: string;
     organizationId: string;
     email: string;
     role: UserRole;
     status: UserStatus;
     firstName: string;
     lastName: string;
   }

   export interface IRequestUser {
     userId: string;
     orgId: string;
     role: UserRole;
   }

2. Create libs/shared/src/constants/roles.enum.ts:
   export enum UserRole { SUPER_ADMIN='super_admin', ORG_ADMIN='org_admin', MANAGER='manager', EMPLOYEE='employee' }
   export enum UserStatus { ACTIVE='active', INACTIVE='inactive', INVITED='invited', SUSPENDED='suspended' }
   export const ROLE_HIERARCHY: Record<UserRole, number> = { super_admin: 4, org_admin: 3, manager: 2, employee: 1 }

3. Create libs/shared/src/decorators/index.ts:
   - @CurrentUser() — extracts IRequestUser from request
   - @Roles(...roles: UserRole[]) — sets metadata for RolesGuard
   - @OrgId() — extracts orgId from JWT
   - @IsAgentRequest() — marks endpoint as requiring Agent-JWT

4. Create libs/shared/src/guards/jwt-auth.guard.ts:
   - Extends AuthGuard('jwt')
   - On activation: verifies token is not in Redis blacklist (key: blacklist:{jti})

5. Create libs/shared/src/guards/roles.guard.ts:
   - Implements CanActivate
   - Reads @Roles() metadata
   - Compares ROLE_HIERARCHY[user.role] >= ROLE_HIERARCHY[required]
   - Returns 403 FORBIDDEN if insufficient

6. Create libs/shared/src/events/nats-patterns.ts with ALL NATS patterns as constants:
   export const NATS_PATTERNS = {
     AUTH: {
       LOGIN: 'auth.login',
       REFRESH: 'auth.refresh',
       VALIDATE_TOKEN: 'auth.validate_token',
       LOGOUT: 'auth.logout',
       LOGOUT_ALL: 'auth.logout_all',
       MFA_SETUP: 'auth.mfa.setup',
       MFA_VERIFY: 'auth.mfa.verify',
       MFA_CHALLENGE: 'auth.mfa.challenge',
       INVITE_VALIDATE: 'auth.invite.validate',
       PASSWORD_RESET: 'auth.password.reset',
       REVOKE_USER: 'auth.revoke_user',
     },
     USER: { ... all user patterns },
     PROJECT: { ... all project patterns },
     TASK: { ... all task patterns },
     TIME: { ... all time patterns },
     AGENT: { ... all agent patterns },
     SCREENSHOT: { ... all screenshot patterns },
     REPORT: { ... all report patterns },
     NOTIF: { ... all notif patterns },
     ADMIN: { ... all admin patterns },
   }

7. Create libs/shared/src/dto/common.dto.ts:
   - PaginationDto: page (default 1), limit (default 25, max 100)
   - ApiResponseDto<T>: success, data, meta, request_id
   - ErrorResponseDto: success=false, error: { code, message, details, request_id }

8. Export everything from libs/shared/src/index.ts

9. Update tsconfig.json to include path alias: "@app/shared": ["libs/shared/src/index.ts"]
```

---

## PHASE 1 — AUTH-SVC (Port 3001)

---

### TASK 1.1 — auth-svc: TypeORM Entities

```
Create TypeORM entities for auth-svc at apps/auth-svc/src/entities/.
Database: rwptms_auth (PostgreSQL)

1. User entity (auth fields only — profile fields in user-svc):
   @Entity('users')
   export class AuthUser {
     @PrimaryGeneratedColumn('uuid') id: string
     @Column({ unique: true }) email: string
     @Column() password_hash: string
     @Column({ type: 'enum', enum: UserRole, default: UserRole.EMPLOYEE }) role: UserRole
     @Column({ type: 'enum', enum: UserStatus, default: UserStatus.INVITED }) status: UserStatus
     @Column({ default: false }) mfa_enabled: boolean
     @Column({ nullable: true }) mfa_secret: string  // AES-256 encrypted
     @Column({ nullable: true }) invitation_token: string
     @Column({ type: 'timestamptz', nullable: true }) invitation_expires: Date
     @Column({ type: 'timestamptz', nullable: true }) last_login_at: Date
     @CreateDateColumn() created_at: Date
     @UpdateDateColumn() updated_at: Date
   }

2. RefreshToken entity:
   @Entity('refresh_tokens')
   export class RefreshToken {
     @PrimaryGeneratedColumn('uuid') id: string
     @Column() user_id: string
     @Column({ unique: true }) token_hash: string
     @Column({ type: 'timestamptz' }) expires_at: Date
     @Column({ type: 'timestamptz', nullable: true }) revoked_at: Date
     @Column({ nullable: true }) ip_address: string
     @Column({ type: 'text', nullable: true }) user_agent: string
     @CreateDateColumn() created_at: Date
   }

3. MfaSecret entity:
   @Entity('mfa_secrets')
   export class MfaSecret {
     @PrimaryGeneratedColumn('uuid') id: string
     @Column({ unique: true }) user_id: string
     @Column() encrypted_secret: string
     @Column({ type: 'text', array: true, nullable: true }) backup_codes: string[]
     @Column({ default: false }) is_active: boolean
     @CreateDateColumn() created_at: Date
   }

4. PasswordResetToken entity:
   @Entity('password_reset_tokens')
   export class PasswordResetToken {
     @PrimaryGeneratedColumn('uuid') id: string
     @Column() user_id: string
     @Column({ unique: true }) token_hash: string
     @Column({ type: 'timestamptz' }) expires_at: Date
     @Column({ default: false }) used: boolean
     @CreateDateColumn() created_at: Date
   }

5. Configure TypeORM in auth-svc AppModule:
   TypeOrmModule.forRoot({
     type: 'postgres',
     url: process.env.AUTH_DB_URL,
     entities: [AuthUser, RefreshToken, MfaSecret, PasswordResetToken],
     synchronize: false,  // never true in production
     migrations: ['dist/apps/auth-svc/migrations/*.js'],
     migrationsRun: true,
   })

6. Create the first migration for auth-svc that creates all 4 tables with proper indexes
```

---

### TASK 1.2 — auth-svc: Services (TokenService, MfaService, PasswordService)

```
Implement the core service layer for auth-svc at apps/auth-svc/src/services/.

1. TokenService (apps/auth-svc/src/services/token.service.ts):

   generateTokenPair(userId, orgId, role):
   - Create RS256 access token (15 min): payload { sub: userId, org: orgId, role, jti: uuidv4() }
   - Sign with JWT_PRIVATE_KEY using RS256 algorithm
   - Create refresh token: 64 random bytes, hex encoded
   - Hash refresh token with bcrypt cost=10 before storing
   - Store RefreshToken entity with ip_address, user_agent, expires_at = now + 7 days
   - Store jti in Redis: SET blacklist_whitelist:{jti} 1 EX 900 (for fast validation)
   - Return { access_token, refresh_token, expires_in: 900 }

   rotateRefreshToken(oldToken, ipAddress, userAgent):
   - Hash incoming token with bcrypt, find in refresh_tokens table
   - If not found: throw RpcException('REFRESH_TOKEN_INVALID')
   - If revoked_at is set: THIS IS TOKEN REUSE — call revokeAllUserTokens() then throw TOKEN_REUSE_DETECTED
   - If expired: throw REFRESH_TOKEN_INVALID
   - Set revoked_at = NOW() on old token
   - Generate new token pair and return

   revokeAllUserTokens(userId, reason):
   - UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = userId AND revoked_at IS NULL
   - For each active token: add jti to Redis blacklist: SET blacklist:{jti} 1 EX {remaining_ttl}
   - Log to audit via NATS event

   verifyAccessToken(token):
   - jwt.verify with RS256 public key
   - Check Redis: GET blacklist:{jti} — if exists throw TOKEN_REVOKED
   - Return IJwtPayload or throw TokenExpired / TokenInvalid

2. MfaService (apps/auth-svc/src/services/mfa.service.ts):
   - Use 'speakeasy' npm package for TOTP
   - generateMfaSecret(userId):
       Generate 32-char base32 TOTP secret
       AES-256-GCM encrypt it with MFA_ENCRYPTION_KEY env var
       Save to mfa_secrets table (is_active=false until verified)
       Generate 8 backup codes (random hex), hash each with bcrypt, store array
       Generate otpauth_uri with speakeasy
       Return { otpauth_uri, backup_codes (plain, shown once) }
   - verifyTotpCode(userId, code):
       Fetch encrypted secret from mfa_secrets
       Decrypt AES-256-GCM
       speakeasy.totp.verify with window:1 (allows 30s drift)
       Return boolean

3. PasswordService (apps/auth-svc/src/services/password.service.ts):
   - hashPassword(plain): bcrypt.hash(plain, 12)
   - verifyPassword(plain, hash): bcrypt.compare(plain, hash) — timing safe
   - generateResetToken(): crypto.randomBytes(32).toString('hex')
   - hashResetToken(token): SHA-256 hex digest (not bcrypt — for fast lookup)

4. Install required packages:
   pnpm add speakeasy qrcode jsonwebtoken
   pnpm add @types/speakeasy @types/qrcode -D
```

---

### TASK 1.3 — auth-svc: AuthService + NATS Controller

```
Implement the main AuthService and NATS message handler controller for auth-svc.

AuthService (apps/auth-svc/src/auth.service.ts):

  login(dto: LoginDto, meta: { ip, userAgent }):
  1. Find user by email — if not found: throw generic INVALID_CREDENTIALS (timing safe)
  2. verifyPassword(dto.password, user.password_hash)
  3. If fails: increment Redis counter login_fails:{ip}, add 200ms * count delay after 3rd fail
  4. If counter >= 10: set user.status = 'locked_temp', throw ACCOUNT_LOCKED
  5. Check user.status === 'active' — throw ACCOUNT_SUSPENDED if not
  6. If user.mfa_enabled: generate short-lived MFA JWT (5 min, audience='mfa-challenge'), return { status: 'mfa_required', mfa_token }
  7. Generate token pair via TokenService
  8. Update user.last_login_at = NOW()
  9. Clear login failure counter in Redis
  10. Emit NATS event: 'audit.log' { action: 'login', userId, ip }
  11. Return { access_token, refresh_token, expires_in: 900, user: { id, email, role, org_id } }

  mfaChallenge(mfaToken, totpCode):
  1. Verify mfa_token JWT — must have audience='mfa-challenge'
  2. Verify TOTP code via MfaService.verifyTotpCode
  3. Generate full token pair and return

  logout(userId, refreshToken):
  1. Hash incoming refreshToken
  2. Find and revoke in DB: SET revoked_at = NOW()
  3. Add jti to Redis blacklist
  4. Return { success: true }

  refresh(refreshToken, ip, userAgent):
  1. Call TokenService.rotateRefreshToken

AuthController (apps/auth-svc/src/auth.controller.ts):
  - @MessagePattern(NATS_PATTERNS.AUTH.LOGIN) login()
  - @MessagePattern(NATS_PATTERNS.AUTH.REFRESH) refresh()
  - @MessagePattern(NATS_PATTERNS.AUTH.VALIDATE_TOKEN) validateToken()
  - @MessagePattern(NATS_PATTERNS.AUTH.LOGOUT) logout()
  - @MessagePattern(NATS_PATTERNS.AUTH.LOGOUT_ALL) logoutAll()
  - @MessagePattern(NATS_PATTERNS.AUTH.MFA_SETUP) mfaSetup()
  - @MessagePattern(NATS_PATTERNS.AUTH.MFA_VERIFY) mfaVerify()
  - @MessagePattern(NATS_PATTERNS.AUTH.MFA_CHALLENGE) mfaChallenge()
  - @MessagePattern(NATS_PATTERNS.AUTH.PASSWORD_RESET) passwordReset()
  - @MessagePattern(NATS_PATTERNS.AUTH.REVOKE_USER) revokeUser()
  - @MessagePattern(NATS_PATTERNS.AUTH.INVITE_VALIDATE) validateInviteToken()

auth-svc main.ts bootstrap:
  const app = await NestFactory.createMicroservice(AppModule, {
    transport: Transport.NATS,
    options: { servers: [process.env.NATS_URL], queue: 'auth-svc' }
  });
  await app.listen();
```

---

### TASK 1.4 — Gateway: Auth Routes + JWT Strategy

```
Implement the auth routes in the API Gateway that proxy to auth-svc via NATS.

1. Gateway JWT Strategy (apps/gateway/src/strategies/jwt.strategy.ts):
   - PassportStrategy(Strategy) with RS256 public key
   - jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken()
   - validate(payload: IJwtPayload):
       Check Redis blacklist: GET blacklist:{payload.jti}
       If blacklisted: throw UnauthorizedException('TOKEN_REVOKED')
       Return { userId: payload.sub, orgId: payload.org, role: payload.role }

2. Gateway AppModule setup:
   - Register @nestjs/throttler with Redis store (ThrottlerModule.forRoot)
   - Register PassportModule
   - Register global ValidationPipe: whitelist: true, transform: true, forbidNonWhitelisted: true
   - Register GlobalExceptionFilter that catches RpcException and HttpException
   - Register RequestIdInterceptor (adds X-Request-ID uuid to every request)
   - Register AuditInterceptor (emits audit event on all mutating requests)
   - Register TimeoutInterceptor (30s timeout on all routes)
   - Inject NATS ClientProxy for each microservice using SERVICE name tokens:
       AUTH_SERVICE, USER_SERVICE, PROJECT_SERVICE, TASK_SERVICE, TIME_SERVICE,
       AGENT_SERVICE, SCREENSHOT_SERVICE, REPORT_SERVICE, NOTIF_SERVICE, ADMIN_SERVICE

3. Auth Gateway Controller (apps/gateway/src/controllers/auth.controller.ts):
   @Controller({ path: 'auth', version: '1' })

   POST /register — Public — proxies to auth-svc 'auth.register' — body: RegisterDto
   POST /login — @Throttle(10/15min) — Public — proxies to 'auth.login'
   POST /refresh — Public — proxies to 'auth.refresh'
   POST /logout — @UseGuards(JwtAuthGuard) — proxies to 'auth.logout'
   POST /logout-all — @UseGuards(JwtAuthGuard) — proxies to 'auth.logout_all'
   POST /forgot-password — @Throttle(5/hour) — Public — proxies to 'auth.forgot_password'
   POST /reset-password — Public — proxies to 'auth.password.reset'
   POST /mfa/setup — @UseGuards(JwtAuthGuard) — proxies to 'auth.mfa.setup'
   POST /mfa/verify — @UseGuards(JwtAuthGuard) — proxies to 'auth.mfa.verify'
   POST /mfa/disable — @UseGuards(JwtAuthGuard) — proxies to 'auth.mfa.disable'
   POST /mfa/challenge — Public (MFA token) — proxies to 'auth.mfa.challenge'
   POST /invite/accept — Public — proxies to 'auth.invite.accept'

4. All proxy calls use: firstValueFrom(this.authClient.send(pattern, { ...dto, ip, userAgent }))

5. GlobalExceptionFilter:
   @Catch()
   export class GlobalExceptionFilter implements ExceptionFilter {
     catch(exception: unknown, host: ArgumentsHost) {
       if (exception instanceof RpcException) {
         const err = exception.getError() as any;
         const status = HTTP_STATUS_MAP[err.code] ?? 500;
         return response.status(status).json({ success: false, error: { code: err.code, message: err.message, request_id } });
       }
       if (exception instanceof HttpException) { ... }
       response.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
     }
   }

   HTTP_STATUS_MAP: {
     VALIDATION_ERROR: 400, INVALID_CHECKSUM: 400, INVALID_FILE_TYPE: 400,
     UNAUTHORIZED: 401, TOKEN_EXPIRED: 401, REFRESH_TOKEN_INVALID: 401,
     TOKEN_REUSE_DETECTED: 401, MFA_REQUIRED: 401,
     FORBIDDEN: 403, SCREENSHOTS_DISABLED: 403, ACCOUNT_SUSPENDED: 403,
     NOT_FOUND: 404, ACTIVE_SESSION_EXISTS: 409, SCREENSHOT_INTERVAL: 409,
     PAYLOAD_TOO_LARGE: 413, INVALID_STATE_TRANSITION: 422,
     RATE_LIMIT_EXCEEDED: 429, INTERNAL_ERROR: 500, SERVICE_UNAVAILABLE: 503
   }
```

---

## PHASE 2 — USER-SVC (Port 3002)

---

### TASK 2.1 — user-svc: Entities + TypeORM Setup

```
Create TypeORM entities for user-svc at apps/user-svc/src/entities/.
Database: rwptms_users

1. Organization entity:
   @Entity('organizations')
   - id: uuid PK
   - name: varchar(255) NOT NULL
   - slug: varchar(100) UNIQUE NOT NULL
   - logo_url: varchar(500)
   - plan: varchar(50) default 'starter'
   - max_users: int default 10
   - timezone: varchar(100) default 'UTC'
   - work_start_time: time default '09:00:00'
   - work_end_time: time default '17:00:00'
   - work_days: varchar(20) default '1,2,3,4,5'
   - is_active: boolean default true
   - created_at, updated_at: timestamptz

2. UserProfile entity:
   @Entity('users')
   - id: uuid PK (same UUID as auth-svc users — must be kept in sync)
   - organization_id: uuid FK
   - email: varchar(255) UNIQUE
   - first_name, last_name: varchar(100)
   - avatar_url: varchar(500)
   - role: UserRole enum
   - status: UserStatus enum
   - department, job_title: varchar(150)
   - phone: varchar(30)
   - timezone: varchar(100) default 'UTC'
   - last_login_at: timestamptz
   - created_at, updated_at: timestamptz

3. Team entity:
   @Entity('teams')
   - id, organization_id, name, description, manager_id (FK to users), color
   - created_at, updated_at

4. TeamMember entity:
   @Entity('team_members')
   - id, team_id (FK), user_id (FK)
   - joined_at
   - UNIQUE constraint: (team_id, user_id)

5. Invitation entity:
   @Entity('invitations')
   - id, organization_id, email, role, invited_by (FK users.id)
   - token_hash, expires_at, accepted_at
   - created_at

6. Create migration file for all user-svc tables
7. Add indexes: organization_id on users, team_members; email on users
```

---

### TASK 2.2 — user-svc: Services + NATS Controller

```
Implement UserService, OrgService, TeamService for user-svc and the NATS controller.

UserService (apps/user-svc/src/services/user.service.ts):

  findAll(orgId, filters: { role?, status?, search?, page, limit }):
  - Query UserProfile WHERE organization_id = orgId
  - Apply role/status filters if provided
  - If search: WHERE ILIKE '%search%' on first_name, last_name, email
  - Return paginated result with meta

  findOne(id, orgId):
  - Find by id AND organization_id (always scope to org)
  - Throw NOT_FOUND if not found

  invite(dto: InviteUserDto, invitedBy, orgId):
  - Check org user count vs max_users limit
  - Check no existing active user with that email in org
  - Generate 72h invitation token (random 32 bytes hex)
  - Hash token with SHA-256 for storage
  - Create Invitation record
  - Emit NATS event: 'user.invited' { email, token (plain), orgId, role }
  - notif-svc will send the email

  acceptInvite(token, password):
  - Validate token exists, not expired, not accepted
  - Call auth-svc: auth.validate_invite_token
  - Create UserProfile record
  - Mark invitation as accepted
  - Return user

  update(id, orgId, dto):
  - Find user, validate org scope
  - If role is being changed: emit 'user.role_changed' NATS event
  - Save and return updated user

  deactivate(id, orgId):
  - Soft delete: set status = 'inactive'
  - Emit 'user.deactivated' { userId: id } — auth-svc will revoke all tokens

TeamService:
  create(dto, orgId): Create team, emit 'team.created'
  addMember(teamId, userId, orgId): Insert team_members, emit 'team.member_added' { teamId, userId }
  removeMember(teamId, userId, orgId): Delete from team_members

NATS Controller patterns:
  @MessagePattern('user.find_all')
  @MessagePattern('user.find_one')
  @MessagePattern('user.invite')
  @MessagePattern('user.accept_invite')
  @MessagePattern('user.update')
  @MessagePattern('user.deactivate')
  @MessagePattern('user.list_active')  ← used by report-svc cron
  @MessagePattern('team.create')
  @MessagePattern('team.add_member')
  @MessagePattern('team.remove_member')
  @MessagePattern('org.get')
  @MessagePattern('org.update')
  @MessagePattern('org.get_stats')

Gateway User Routes Controller (apps/gateway/src/controllers/user.controller.ts):
  GET  /api/v1/auth/me           → user.find_one (current user)
  PUT  /api/v1/auth/me           → user.update (current user)
  PUT  /api/v1/auth/me/password  → auth.change_password
  GET  /api/v1/organizations/me  → org.get
  PUT  /api/v1/organizations/me  → org.update  [@Roles(ORG_ADMIN)]
  GET  /api/v1/users             → user.find_all  [@Roles(MANAGER)]
  POST /api/v1/users/invite      → user.invite  [@Roles(ORG_ADMIN)]
  POST /api/v1/users/invite/bulk → user.invite_bulk  [@Roles(ORG_ADMIN)]
  GET  /api/v1/users/:id         → user.find_one  [@Roles(MANAGER)]
  PUT  /api/v1/users/:id         → user.update  [@Roles(ORG_ADMIN)]
  DELETE /api/v1/users/:id       → user.deactivate  [@Roles(ORG_ADMIN)]
  GET  /api/v1/teams             → team.find_all
  POST /api/v1/teams             → team.create  [@Roles(MANAGER)]
  PUT  /api/v1/teams/:id         → team.update  [@Roles(MANAGER)]
  DELETE /api/v1/teams/:id       → team.delete  [@Roles(ORG_ADMIN)]
  POST /api/v1/teams/:id/members → team.add_member  [@Roles(MANAGER)]
  DELETE /api/v1/teams/:id/members/:userId → team.remove_member  [@Roles(MANAGER)]
```

---

## PHASE 3 — PROJECT-SVC (Port 3003)

---

### TASK 3.1 — project-svc: Full Implementation

```
Implement the complete project-svc microservice. Database: rwptms_projects.

1. Entities:

   Project entity:
   - id, organization_id, name, description, status (project_status enum)
   - owner_id, start_date, target_date, completed_at
   - estimated_hours (decimal), color, is_archived
   - created_at, updated_at

   ProjectMember entity:
   - id, project_id, user_id, role ('owner'|'contributor'|'viewer'), joined_at
   - UNIQUE (project_id, user_id)

   ProjectTeam entity:
   - id, project_id, team_id
   - UNIQUE (project_id, team_id)

   KanbanColumn entity:
   - id, project_id, name, position (int), color, is_done_col (boolean)

2. ProjectService methods:

   create(dto: CreateProjectDto, userId, orgId):
   - Create project record
   - Auto-create 4 default Kanban columns:
       { name: 'To Do',      position: 0, is_done_col: false }
       { name: 'In Progress',position: 1, is_done_col: false }
       { name: 'Review',     position: 2, is_done_col: false }
       { name: 'Done',       position: 3, is_done_col: true  }
   - Add creator as ProjectMember with role='owner'
   - Emit NATS event: 'project.created'

   getKanbanBoard(projectId, userId):
   - assertMembership(userId, projectId)
   - Fetch project with all columns and tasks (JOIN task table via task-svc NATS call)
   - Return organized board: { project, columns: [{ ...column, tasks: [...] }] }

   addMembers(projectId, userIds, orgId):
   - Insert ProjectMember records
   - Emit 'project.member_added' per user

   assertMembership(userId, projectId):
   - Check ProjectMember or ProjectTeam (via team membership)
   - Throw FORBIDDEN if not a member

   reorderColumns(projectId, columnOrder: string[]):
   - Update position for each column id in array

3. NATS @EventPattern handler:
   @EventPattern('team.member_added')
   handleTeamMemberAdded(event):
   - Find all projects with ProjectTeam for this teamId
   - Sync new userId as ProjectMember (contributor) for each

4. NATS Controller patterns:
   project.create, project.find_all, project.find_one,
   project.update, project.delete, project.get_kanban,
   project.add_members, project.remove_member,
   project.add_column, project.delete_column, project.reorder_columns

5. Gateway Project Routes:
   GET  /api/v1/projects                          → project.find_all
   POST /api/v1/projects                          → project.create  [@Roles(MANAGER)]
   GET  /api/v1/projects/:id                      → project.find_one
   PUT  /api/v1/projects/:id                      → project.update  [@Roles(MANAGER)]
   DELETE /api/v1/projects/:id                    → project.delete  [@Roles(ORG_ADMIN)]
   GET  /api/v1/projects/:id/members              → project.get_members
   POST /api/v1/projects/:id/members              → project.add_members  [@Roles(MANAGER)]
   DELETE /api/v1/projects/:id/members/:userId    → project.remove_member  [@Roles(MANAGER)]
   GET  /api/v1/projects/:id/kanban               → project.get_kanban
   PUT  /api/v1/projects/:id/columns/reorder      → project.reorder_columns  [@Roles(MANAGER)]
   POST /api/v1/projects/:id/columns              → project.add_column  [@Roles(MANAGER)]
   DELETE /api/v1/projects/:id/columns/:colId     → project.delete_column  [@Roles(MANAGER)]
```

---

## PHASE 4 — TASK-SVC (Port 3004)

---

### TASK 4.1 — task-svc: Entities + State Machine

```
Implement task-svc with full task lifecycle management. Database: rwptms_tasks.

1. Entities:

   Task entity (full fields):
   - id, project_id, column_id, parent_task_id (self-ref nullable)
   - title, description, assignee_id, created_by
   - status: task_status enum (todo|in_progress|review|done|cancelled)
   - priority: task_priority enum (critical|high|medium|low)
   - due_date, estimated_hours, actual_hours (decimal)
   - position (int), tags (text array), completed_at
   - is_archived (boolean)
   - created_at, updated_at

   TaskDependency entity:
   - id, task_id (blocked), depends_on_id (blocker)
   - created_at
   - UNIQUE(task_id, depends_on_id), CHECK task_id != depends_on_id

   TaskComment entity:
   - id, task_id, user_id, content (text), is_edited
   - created_at, updated_at

   TaskAttachment entity:
   - id, task_id, uploaded_by, file_name, file_size, file_type, storage_path
   - created_at

   TaskHistory entity (immutable — never update):
   - id, task_id, changed_by, field_name, old_value, new_value, changed_at

2. Task State Machine — enforced in TaskService.changeStatus():

   ALLOWED_TRANSITIONS = {
     todo:        ['in_progress'],
     in_progress: ['review', 'done'],
     review:      ['in_progress', 'done'],
     done:        ['in_progress'],  // manager only
     cancelled:   [],               // terminal
   }

   changeStatus(taskId, newStatus, userId, userRole):
   - Fetch task
   - Check ALLOWED_TRANSITIONS[task.status].includes(newStatus) — throw INVALID_STATE_TRANSITION if not
   - Special rules:
       done→in_progress: only MANAGER or SUPER_ADMIN can do this
       *→cancelled: only MANAGER or SUPER_ADMIN
   - Update task.status, set completed_at if newStatus === 'done'
   - Create TaskHistory record: { field_name: 'status', old_value, new_value, changed_by }
   - Emit appropriate NATS events based on transition:
       todo→in_progress:   emit 'task.started'    { taskId, userId, sessionData }
       in_progress→review: emit 'task.in_review'   { taskId, userId }
       *→done:             emit 'task.completed'   { taskId, userId, projectId }
       review→in_progress: emit 'task.rejected'    { taskId, userId }
       *→cancelled:        emit 'task.cancelled'   { taskId, userId }
       done→in_progress:   emit 'task.reopened'    { taskId, userId }
   - Also emit 'task.status_changed' for ws-gateway to broadcast

3. TaskService additional methods:

   create(dto: CreateTaskDto, userId, orgId):
   - Validate column_id belongs to a project user has access to
   - Set position = MAX(position in column) + 1
   - Create task
   - Emit 'task.created' { taskId, assigneeId, projectId }
   - Create TaskHistory entry

   update(taskId, dto, userId):
   - Detect changed fields
   - Create TaskHistory entry for each changed field
   - Emit 'task.updated' if assignee changed: emit 'task.assigned'

   reposition(taskId, newColumnId, newPosition, userId):
   - Move task to new column (also updates status based on column.is_done_col)
   - Reorder other tasks in affected columns

4. NATS patterns: task.create, task.find_all, task.find_one, task.update,
   task.change_status, task.reposition, task.delete,
   task.add_comment, task.update_comment, task.delete_comment,
   task.add_attachment, task.delete_attachment,
   task.get_history, task.add_dependency, task.remove_dependency

5. Gateway Task Routes (all require JwtAuthGuard):
   GET    /api/v1/tasks                              → task.find_all
   POST   /api/v1/tasks                              → task.create
   GET    /api/v1/tasks/:id                          → task.find_one
   PUT    /api/v1/tasks/:id                          → task.update
   PATCH  /api/v1/tasks/:id/status                   → task.change_status
   PATCH  /api/v1/tasks/:id/position                 → task.reposition
   DELETE /api/v1/tasks/:id                          → task.delete [@Roles(MANAGER)]
   POST   /api/v1/tasks/:id/comments                 → task.add_comment
   PUT    /api/v1/tasks/:id/comments/:commentId      → task.update_comment
   DELETE /api/v1/tasks/:id/comments/:commentId      → task.delete_comment
   POST   /api/v1/tasks/:id/attachments              → task.add_attachment
   DELETE /api/v1/tasks/:id/attachments/:attachId    → task.delete_attachment
   GET    /api/v1/tasks/:id/history                  → task.get_history
   POST   /api/v1/tasks/:id/dependencies             → task.add_dependency
   DELETE /api/v1/tasks/:id/dependencies/:depId      → task.remove_dependency
```

---

## PHASE 5 — TIME-SVC (Port 3005)

---

### TASK 5.1 — time-svc: Full Implementation

```
Implement time-svc — work session check-in/out, task timers, break management.
Database: rwptms_time.

1. Entities:

   WorkSession entity:
   - id, user_id, organization_id
   - status: work_session_status enum (active|on_break|completed)
   - checked_in_at, checked_out_at
   - total_secs, active_secs, idle_secs
   - productivity_pct (decimal 5,2)
   - date (DATE — calendar date in user's timezone)
   - ip_address, agent_version
   - UNIQUE(user_id, date)

   WorkSessionBreak entity:
   - id, work_session_id (FK), break_type enum
   - started_at, ended_at, duration_secs

   TaskSession entity:
   - id, task_id, user_id
   - status: session_status enum (active|paused|completed)
   - started_at, paused_at, ended_at
   - duration_secs (null while active)
   - notes (text)

2. TimeService methods:

   checkin(dto: { userId, orgId, timezone, ip, agentVersion }):
   - todayDate = today in user's timezone (use date-fns-tz)
   - Check no existing session WHERE user_id=userId AND date=todayDate AND status!='completed'
   - If exists: throw ACTIVE_SESSION_EXISTS
   - Create WorkSession { status: 'active', checked_in_at: NOW(), date: todayDate }
   - Emit NATS event: 'employee.checked_in' { userId, sessionId, orgId }
   - Return session

   checkout(userId, orgId):
   - Find active session for userId today
   - Set status='completed', checked_out_at=NOW()
   - Compute total_secs = (checked_out_at - checked_in_at) in seconds
   - Compute active_secs from activity_logs via NATS call to agent-svc: 'agent.get_session_metrics'
   - idle_secs = total_secs - active_secs - break_secs
   - productivity_pct = (active_secs / (active_secs + idle_secs)) * 100
   - Save session
   - Emit 'employee.checked_out' { userId, sessionId, summary: { total_secs, active_secs, productivity_pct } }

   startBreak(userId, breakType):
   - Find active session
   - Set session.status = 'on_break'
   - Create WorkSessionBreak { started_at: NOW(), break_type }
   - Return session

   endBreak(userId):
   - Find active break for session
   - Set break.ended_at = NOW()
   - break.duration_secs = ended_at - started_at
   - Set session.status = 'active'

   startTaskSession(taskId, userId):
   - Check no other active task session for this user: throw if exists (only 1 active at a time)
   - Create TaskSession { status: 'active', started_at: NOW() }
   - Return session

   pauseTaskSession(taskId, userId):
   - Find active TaskSession for taskId+userId
   - Set paused_at = NOW(), status = 'paused'

   resumeTaskSession(taskId, userId):
   - Find paused TaskSession, set status = 'active', paused_at = NULL

   stopTaskSession(taskId, userId):
   - Find active/paused session
   - Set status='completed', ended_at=NOW()
   - Compute duration_secs accounting for pause periods
   - Emit 'task.session.completed' so task-svc can update task.actual_hours

   validateSession(sessionId, userId): { active: boolean }  ← called by agent-svc

3. NATS patterns (all @MessagePattern):
   time.checkin, time.checkout, time.break_start, time.break_end,
   time.get_today, time.get_sessions, time.update_session,
   time.get_timeline, time.task_session_start, time.task_session_pause,
   time.task_session_resume, time.task_session_stop, time.get_task_sessions,
   time.update_task_session, time.validate_session, time.get_session_metrics

4. Gateway Time Routes:
   POST /api/v1/work-sessions/checkin              → time.checkin
   POST /api/v1/work-sessions/checkout             → time.checkout
   POST /api/v1/work-sessions/break/start          → time.break_start
   POST /api/v1/work-sessions/break/end            → time.break_end
   GET  /api/v1/work-sessions/today                → time.get_today
   GET  /api/v1/work-sessions                      → time.get_sessions [@Roles(MANAGER)]
   PUT  /api/v1/work-sessions/:id                  → time.update_session [@Roles(MANAGER)]
   GET  /api/v1/work-sessions/:id/timeline         → time.get_timeline [@Roles(MANAGER)]
   POST /api/v1/tasks/:id/sessions/start           → time.task_session_start
   POST /api/v1/tasks/:id/sessions/pause           → time.task_session_pause
   POST /api/v1/tasks/:id/sessions/resume          → time.task_session_resume
   POST /api/v1/tasks/:id/sessions/stop            → time.task_session_stop
   GET  /api/v1/tasks/:id/sessions                 → time.get_task_sessions
   PUT  /api/v1/tasks/:id/sessions/:sessionId      → time.update_task_session [@Roles(MANAGER)]
```

---

## PHASE 6 — AGENT-SVC (Port 3006)

---

### TASK 6.1 — agent-svc: Activity Ingestion + Heartbeat

```
Implement agent-svc — the telemetry ingestion service for the Flutter Desktop Agent.
Database: rwptms_agent.

1. Entities:

   ActivityLog entity:
   - id, user_id, work_session_id (FK), organization_id
   - app_name (varchar 255), window_title (varchar 500)
   - activity_type enum (active|idle)
   - app_category enum (productive|neutral|distracting|uncategorized)
   - started_at, ended_at (timestamptz), duration_secs (int)
   - recorded_at (server receipt time)
   - UNIQUE(user_id, app_name, started_at) — deduplication key

   AppClassification entity:
   - id, organization_id (nullable = global rule), app_name
   - category: app_category enum, is_global (boolean)
   - created_by, created_at, updated_at
   - UNIQUE(organization_id, app_name)

   AgentInstallation entity:
   - id, user_id, organization_id
   - platform ('windows'|'macos'|'linux'), agent_version, hostname
   - first_seen_at, last_seen_at, is_active

2. AgentService methods:

   registerInstallation(dto: { userId, orgId, platform, agentVersion, hostname }):
   - Upsert AgentInstallation on (user_id, hostname) — update last_seen_at, agent_version

   getConfig(userId, orgId):
   - Call admin-svc: 'admin.get_policy' { orgId }
   - Return monitoring policy for this org
   - Cache in Redis: policy:{orgId} with 5 min TTL

   ingestActivityBatch(dto: ActivityBatchDto):
   - Call time-svc: time.validate_session { sessionId, userId } → must be active
   - Filter valid records: validate started_at < ended_at, duration_secs > 0
   - Deduplicate: skip records with existing (user_id, app_name, started_at)
   - Sanitize window titles:
       const SENSITIVE_PATTERNS = /password|passwd|pin|secret|token|credential|ssn|credit.?card/gi;
       title = title.replace(SENSITIVE_PATTERNS, '[REDACTED]')
   - Classify each app:
       1. Check Redis cache: classification:{orgId}:{appName}
       2. Check AppClassification WHERE organization_id=orgId AND app_name=appName
       3. Fall back to global rules: WHERE is_global=true AND app_name=appName
       4. Default: 'uncategorized'
       5. Cache result in Redis: SET classification:{orgId}:{appName} {category} EX 3600
   - Bulk insert using TypeORM createQueryBuilder().insert().orIgnore()
   - Emit 'session.metrics.update' { sessionId, records }
   - Return { accepted: count, rejected: count }

   processHeartbeat(dto: { userId, orgId, current_app, activity_type, idle_seconds }):
   - Store in Redis: SET heartbeat:{userId} {JSON} EX 60
   - Emit NATS event: 'employee.status' { userId, orgId, status: dto.activity_type, current_app: dto.current_app }
   - Return { ok: true }

   classifyApp(orgId, appName):
   (Extracted helper — as described in ingestActivityBatch)

3. NATS patterns:
   agent.register, agent.get_config, agent.session_sync,
   agent.activity_batch, agent.heartbeat,
   agent.get_activity, agent.get_activity_today, agent.get_app_usage,
   agent.get_session_metrics,
   app_classification.list, app_classification.create,
   app_classification.update, app_classification.delete

4. Gateway Agent Routes:
   POST /api/v1/agent/register               → agent.register  [AgentJWT]
   GET  /api/v1/agent/config                 → agent.get_config  [AgentJWT]
   POST /api/v1/agent/session/sync           → agent.session_sync  [AgentJWT]
   POST /api/v1/agent/activity/batch         → agent.activity_batch  [AgentJWT] @Throttle(30/min)
   POST /api/v1/agent/activity/heartbeat     → agent.heartbeat  [AgentJWT] @Throttle(5/min per user)
   GET  /api/v1/activity                     → agent.get_activity  [@Roles(MANAGER)]
   GET  /api/v1/activity/:userId/today       → agent.get_activity_today  [@Roles(MANAGER)]
   GET  /api/v1/activity/:userId/apps        → agent.get_app_usage  [@Roles(MANAGER)]
   GET  /api/v1/app-classifications          → app_classification.list  [@Roles(MANAGER)]
   POST /api/v1/app-classifications          → app_classification.create  [@Roles(ORG_ADMIN)]
   PUT  /api/v1/app-classifications/:id      → app_classification.update  [@Roles(ORG_ADMIN)]
   DELETE /api/v1/app-classifications/:id    → app_classification.delete  [@Roles(ORG_ADMIN)]
```

---

## PHASE 7 — SCREENSHOT-SVC (Port 3007)

---

### TASK 7.1 — screenshot-svc: Upload Pipeline + Storage

```
Implement screenshot-svc — handles secure upload, compression, storage, and retrieval.
Database: rwptms_screenshots. Storage: MinIO (S3-compatible).

1. Screenshot entity:
   - id, user_id, work_session_id, organization_id
   - status: screenshot_status enum (pending|uploaded|failed|deleted)
   - storage_path, file_size, thumbnail_path
   - checksum (SHA-256 hex, varchar 64)
   - captured_at, uploaded_at
   - retention_days (int default 30)
   - expires_at (computed: captured_at + retention_days days)

2. Install packages:
   pnpm add sharp minio crypto-js multer @nestjs/platform-express
   pnpm add @types/multer -D

3. ScreenshotService methods:

   checkInterval(userId, orgId):
   - Get org policy via admin-svc NATS call
   - Find last screenshot for user: MAX(captured_at)
   - If NOW - last_captured < policy.screenshot_interval_mins: throw SCREENSHOT_INTERVAL
   - Return { allowed: true, next_allowed_at }

   processUpload(file: Express.Multer.File, dto: UploadScreenshotDto, userId, orgId):
   Step 1: Verify time-svc: time.validate_session { dto.work_session_id, userId } → must be active
   Step 2: Get policy from admin-svc — screenshots_enabled must be TRUE → throw SCREENSHOTS_DISABLED if not
   Step 3: Validate magic bytes:
             PNG: first 8 bytes = [137,80,78,71,13,10,26,10]
             JPEG: first 3 bytes = [255,216,255]
             If neither: throw INVALID_FILE_TYPE
   Step 4: Verify SHA-256 checksum:
             computed = crypto.createHash('sha256').update(file.buffer).digest('hex')
             If computed !== dto.checksum: throw INVALID_CHECKSUM
   Step 5: Compress to WebP using sharp:
             const webp = await sharp(file.buffer).webp({ quality: 75 }).toBuffer()
   Step 6: Generate thumbnail:
             const thumb = await sharp(file.buffer).resize(320, 180, { fit: 'cover' }).webp({ quality: 50 }).toBuffer()
   Step 7: Upload to MinIO:
             const path = `screenshots/{orgId}/{userId}/{date}/{uuid}.webp`
             const thumbPath = `thumbnails/{orgId}/{userId}/{date}/{uuid}_thumb.webp`
             Upload both buffers with SSE (server-side encryption) metadata
   Step 8: Insert Screenshot record with status='uploaded', expires_at computed
   Step 9: Emit 'screenshot.uploaded' { userId, orgId, screenshotId }
   Step 10: Return { id, captured_at, status: 'uploaded' }

   generateSignedUrl(screenshotId, requestingUserId, ttlSeconds = 300):
   - Find screenshot, verify ownership or MANAGER+ role
   - Generate MinIO presigned URL for storage_path, expires in ttlSeconds
   - Return { url, expires_at }

   enforceRetention():
   - @Cron('0 3 * * *') — runs at 3 AM daily
   - Find screenshots WHERE expires_at < NOW() AND status = 'uploaded'
   - For each: delete from MinIO (both full + thumbnail paths)
   - Update status = 'deleted'

4. Gateway Screenshot Routes:
   POST   /api/v1/screenshots/upload         → screenshot.upload [AgentJWT] @UseInterceptors(FileInterceptor('screenshot'))
   GET    /api/v1/screenshots                → screenshot.list [@Roles(MANAGER)]
   GET    /api/v1/screenshots/my             → screenshot.list_own [JWT]
   GET    /api/v1/screenshots/:id            → screenshot.get_signed_url [@Roles(MANAGER)]
   GET    /api/v1/screenshots/:id/thumbnail  → screenshot.get_thumbnail_url [@Roles(MANAGER)]
   DELETE /api/v1/screenshots/:id            → screenshot.delete [@Roles(ORG_ADMIN)]

5. Multer config (only in gateway, not in microservice):
   - Accept only image/png and image/jpeg MIME types
   - Max file size: 10MB (before compression)
   - Store as memory buffer (not disk)
```

---

## PHASE 8 — REPORT-SVC (Port 3008)

---

### TASK 8.1 — report-svc: Analytics, Scheduling, KPI Alerts

```
Implement report-svc — pre-aggregated analytics, scheduled reports, KPI threshold evaluation.
Database: rwptms_reports.

1. Entities:

   ProductivityReport entity:
   - id, user_id, organization_id, report_date (DATE)
   - period: report_period enum (daily|weekly|monthly|custom)
   - total_work_secs, active_secs, idle_secs
   - productivity_pct (decimal 5,2)
   - tasks_started, tasks_completed, tasks_overdue (int)
   - estimated_hours, actual_hours (decimal 8,2)
   - efficiency_pct (decimal 5,2)
   - top_app, productive_app_pct, distracting_app_pct
   - generated_at
   - UNIQUE(user_id, report_date)

   AppUsageSummary entity:
   - id, user_id, report_date (DATE), app_name
   - app_category, total_secs, pct_of_day
   - generated_at
   - UNIQUE(user_id, report_date, app_name)

   KpiThreshold entity:
   - id, organization_id, metric_name (varchar 100)
   - warning_threshold, critical_threshold (decimal)
   - alert_manager, alert_employee (boolean)
   - is_active (boolean)
   - created_at

   KpiAlert entity:
   - id, organization_id, user_id, threshold_id (FK)
   - metric_name, metric_value, severity ('warning'|'critical')
   - triggered_at, resolved_at, is_resolved

   ReportExport entity:
   - id, requested_by, report_type, format ('pdf'|'csv')
   - parameters (jsonb), status ('pending'|'generating'|'ready'|'failed')
   - file_path, file_size, generated_at, expires_at
   - created_at

2. ReportService.generateDailyReport(userId, date):
   - Call time-svc: time.get_sessions { userId, date }
   - Call agent-svc: agent.get_session_metrics { userId, date }
   - Call agent-svc: agent.get_app_usage { userId, date }
   - Call task-svc: task.get_user_stats { userId, date }
   - Compute:
       total_work_secs = checkout_time - checkin_time - break_secs
       active_secs = sum of activity_logs WHERE activity_type='active'
       idle_secs = total_work_secs - active_secs
       productivity_pct = (active_secs / total_work_secs) * 100
       tasks_started = count tasks where first task_session is today
       tasks_completed = count tasks completed today
       top_app = app with highest total_secs in app_usage
       productive_app_pct = (sum productive app secs / total_work_secs) * 100
       distracting_app_pct = (sum distracting app secs / total_work_secs) * 100
   - Upsert ProductivityReport (conflict on user_id, report_date)
   - Upsert AppUsageSummary records per app
   - Call evaluateKpiThresholds(userId, orgId, report)

3. KPI threshold evaluation (evaluateKpiThresholds):
   - Fetch active KpiThresholds for org
   - For each threshold check:
       productivity_pct < threshold.critical_threshold → create KpiAlert severity='critical'
       productivity_pct < threshold.warning_threshold → severity='warning'
       (same logic for idle_pct, tasks_overdue_count, etc.)
   - If alert created AND threshold.alert_manager: emit 'notif.send' { type: 'kpi_breach', managerId, ... }
   - If alert created AND threshold.alert_employee: emit 'notif.send' { type: 'kpi_breach', employeeId, ... }
   - Also emit 'kpi.alert_triggered' → ws-gateway will push to manager room

4. Scheduled job (report-svc cron):
   @Cron('50 23 * * *')  // 11:50 PM — after all users likely checked out
   async runNightlyReports():
   - Call user-svc: user.list_active → get all active user IDs with timezones
   - For each user: add to BullMQ queue: 'generate-daily' job
   - BullMQ worker processes jobs concurrently (concurrency: 10)

   Install: pnpm add @nestjs/bull bull ioredis pdfmake csv-stringify
   Configure BullModule with Redis connection in report-svc AppModule

5. Export service:
   POST /api/v1/reports/export → queues a BullMQ 'export' job
   - For CSV: stream TypeORM query through csv-stringify, upload to MinIO
   - For PDF: use pdfmake to render report template, upload to MinIO
   - Update ReportExport record status to 'ready' with file URL
   - Emit 'report.export_ready' → ws-gateway pushes to user room

6. NATS patterns:
   report.get_productivity_me, report.get_productivity_user,
   report.get_productivity_team, report.get_productivity_org,
   report.get_app_usage, report.get_timeline, report.get_comparison,
   report.queue_export, report.get_export_status,
   report.get_manager_dashboard, report.get_kpi_alerts,
   report.create_kpi_threshold, report.update_kpi_threshold, report.delete_kpi_threshold

7. Gateway Report Routes (all require JwtAuthGuard):
   GET  /api/v1/reports/productivity/me            [@CurrentUser]
   GET  /api/v1/reports/productivity/:userId       [@Roles(MANAGER)]
   GET  /api/v1/reports/productivity/team/:teamId  [@Roles(MANAGER)]
   GET  /api/v1/reports/productivity/org           [@Roles(ORG_ADMIN)]
   GET  /api/v1/reports/apps/:userId               [@Roles(MANAGER)]
   GET  /api/v1/reports/timeline/:userId           [@Roles(MANAGER)]
   GET  /api/v1/reports/comparison                 [@Roles(MANAGER)]
   POST /api/v1/reports/export                     [@Roles(MANAGER)]
   GET  /api/v1/reports/export/:exportId
   GET  /api/v1/dashboard/manager                  [@Roles(MANAGER)]
   GET  /api/v1/reports/kpi/alerts                 [@Roles(MANAGER)]
   POST /api/v1/reports/kpi/thresholds             [@Roles(ORG_ADMIN)]
   PUT  /api/v1/reports/kpi/thresholds/:id         [@Roles(ORG_ADMIN)]
   DELETE /api/v1/reports/kpi/thresholds/:id       [@Roles(ORG_ADMIN)]
```

---

## PHASE 9 — NOTIF-SVC (Port 3009)

---

### TASK 9.1 — notif-svc: Notifications, Email, Webhooks

```
Implement notif-svc — in-app notifications, email delivery via SMTP, and outbound webhooks.
Database: rwptms_notif.

1. Entities:

   Notification entity:
   - id, user_id, organization_id
   - type: notification_type enum
   - status: notification_status enum (unread|read|dismissed)
   - title (varchar 255), body (text)
   - reference_type (varchar 100), reference_id (uuid)
   - created_at, read_at

   NotificationPreference entity:
   - id, user_id (UNIQUE)
   - email_enabled, in_app_enabled (boolean)
   - task_overdue, task_assigned, kpi_breach, report_ready, daily_summary (boolean)

   Webhook entity:
   - id, organization_id, name, url, secret (AES-256 encrypted), events (text[])
   - is_active, created_by, created_at, updated_at

   WebhookDelivery entity:
   - id, webhook_id (FK), event: webhook_event enum
   - payload (jsonb), http_status, response_body
   - attempt_count (int default 1), next_retry_at, delivered_at
   - created_at

2. NotifService — NATS @EventPattern listeners:

   @EventPattern('notif.send')
   async handleNotifSend(event):
   - Check user's NotificationPreference
   - If in_app_enabled: create Notification record, emit 'notification.created' to ws-gateway
   - If email_enabled: queue email job in BullMQ

   @EventPattern('user.invited')
   handleUserInvited(event):
   - Send invitation email with link: {APP_URL}/invite/accept?token={plain_token}
   - Use nodemailer with HTML template

   @EventPattern('task.created')
   handleTaskCreated(event):
   - Create 'task_assigned' notification for assignee
   - If user pref.task_assigned = true: send email

   @EventPattern('task.overdue')
   handleTaskOverdue(event):
   - Create 'task_overdue' notification for assignee and manager
   - Fire webhook for 'task_updated' event type if org has webhook configured

   @EventPattern('kpi.alert_triggered')
   handleKpiAlert(event):
   - Create 'kpi_breach' notifications for configured recipients

   @EventPattern('report.export_ready')
   handleExportReady(event):
   - Create 'report_ready' notification with download link

3. Email service (using nodemailer):
   - Configure SMTP transport from env vars
   - Create BullMQ queue 'email-queue' with Redis
   - Worker sends email, retries up to 3 times on failure
   - HTML templates for: invitation, task_assigned, kpi_breach, password_reset, daily_summary

4. Webhook delivery service:
   deliverWebhook(orgId, event, payload):
   - Find active webhooks for org with matching event in events array
   - For each webhook:
       Compute HMAC-SHA256 signature: sha256=<hex> using webhook.secret
       POST to webhook.url with headers: X-RWPTMS-Signature, Content-Type: application/json
       Set 10s timeout
       Create WebhookDelivery record with result
       If failed (non-2xx or timeout): schedule retry via BullMQ with exponential backoff:
         attempt 1: immediate, 2: 5min, 3: 30min, 4: 2hr, 5: 24hr
       After 5 consecutive failures: set webhook.is_active=false, notify org admin

5. NATS patterns:
   notif.list, notif.mark_read, notif.mark_all_read, notif.dismiss,
   notif.get_preferences, notif.update_preferences,
   webhook.list, webhook.create, webhook.update, webhook.delete, webhook.test,
   webhook.deliveries, webhook.retry_delivery

6. Gateway Notification Routes:
   GET    /api/v1/notifications                          → notif.list
   PATCH  /api/v1/notifications/:id/read                 → notif.mark_read
   PATCH  /api/v1/notifications/read-all                 → notif.mark_all_read
   DELETE /api/v1/notifications/:id                      → notif.dismiss
   GET    /api/v1/notifications/preferences              → notif.get_preferences
   PUT    /api/v1/notifications/preferences              → notif.update_preferences
   GET    /api/v1/webhooks                               → webhook.list [@Roles(ORG_ADMIN)]
   POST   /api/v1/webhooks                               → webhook.create [@Roles(ORG_ADMIN)]
   PUT    /api/v1/webhooks/:id                           → webhook.update [@Roles(ORG_ADMIN)]
   DELETE /api/v1/webhooks/:id                           → webhook.delete [@Roles(ORG_ADMIN)]
   POST   /api/v1/webhooks/:id/test                      → webhook.test [@Roles(ORG_ADMIN)]
   GET    /api/v1/webhooks/:id/deliveries                → webhook.deliveries [@Roles(ORG_ADMIN)]
   POST   /api/v1/webhooks/:id/deliveries/:dId/retry     → webhook.retry_delivery [@Roles(ORG_ADMIN)]

   Install: pnpm add nodemailer @nestjs/bull bull
   Install: pnpm add @types/nodemailer -D
```

---

## PHASE 10 — ADMIN-SVC (Port 3010)

---

### TASK 10.1 — admin-svc: Policy Management + Audit Logs

```
Implement admin-svc — monitoring policy, audit log, agent version registry, super-admin ops.
Database: rwptms_admin.

1. Entities:

   MonitoringPolicy entity:
   - id, organization_id (UNIQUE)
   - screenshots_enabled (boolean default false)
   - screenshot_interval_mins (int default 10, check 1-60)
   - screenshot_retention_days (int default 30, check 7-365)
   - idle_threshold_mins (int default 5, check 1-30)
   - track_window_titles (boolean default true)
   - employees_can_view_own (boolean default true)
   - policy_version (int default 1) — increment on every update
   - created_at, updated_at

   PolicyAcknowledgement entity:
   - id, user_id, organization_id
   - policy_version (int), acknowledged_at, ip_address
   - UNIQUE(user_id, organization_id)

   AuditLog entity (IMMUTABLE — never update):
   - id, organization_id, user_id (nullable for system actions)
   - action: audit_action enum
   - resource_type (varchar 100), resource_id (uuid)
   - old_values (jsonb), new_values (jsonb)
   - ip_address, user_agent
   - performed_at (timestamptz)

   SystemSetting entity:
   - id, key (UNIQUE varchar 200), value (text), description
   - updated_by (FK), updated_at

   AgentVersion entity:
   - id, version (UNIQUE), platform ('windows'|'macos'|'linux'|'all')
   - release_notes, download_url, checksum
   - is_mandatory (boolean default false), released_at

2. AdminService methods:

   getPolicy(orgId):
   - Find MonitoringPolicy by organization_id
   - If not exists: return default policy (create it)
   - Cache in Redis: policy:{orgId} EX 300

   updatePolicy(orgId, dto, updatedBy, ip):
   - Fetch current policy (capture old_values for audit)
   - Validate: screenshot_interval_mins between 1-60, retention 7-365, idle 1-30
   - Increment policy_version
   - Save updated policy
   - Invalidate Redis cache: DEL policy:{orgId}
   - Emit NATS event: 'policy.updated' { orgId, newPolicy }
   - ws-gateway subscribes and pushes to all org agent sockets
   - Create AuditLog entry with old_values + new_values JSON diff
   - If screenshots_enabled toggled: emit 'policy.screenshots_toggled' for re-acknowledgement

   writeAuditLog(dto: { orgId, userId, action, resourceType, resourceId, oldValues, newValues, ip, userAgent }):
   - INSERT into audit_logs (never update or delete)
   - This is called via NATS @EventPattern('audit.log') from any service

   @EventPattern('audit.log')  ← ALL services emit to this pattern, admin-svc stores it

3. AuditInterceptor in Gateway:
   - @Injectable() class AuditInterceptor implements NestInterceptor
   - On POST/PUT/PATCH/DELETE requests:
       Capture method, url, userId, orgId from request
       After response: emit NATS event 'audit.log' with action determined from HTTP method
   - This means every state-changing API call is automatically logged

4. NATS patterns:
   admin.get_policy, admin.update_policy,
   admin.get_audit_logs, admin.get_audit_log,
   admin.list_installations, admin.deregister_installation,
   admin.get_policy_acknowledgements, admin.acknowledge_policy,
   super.list_orgs, super.update_org, super.get_system_stats,
   super.publish_agent_version, super.get_agent_versions

5. Gateway Admin Routes:
   GET    /api/v1/admin/monitoring-policy            → admin.get_policy [@Roles(ORG_ADMIN)]
   PUT    /api/v1/admin/monitoring-policy            → admin.update_policy [@Roles(ORG_ADMIN)]
   GET    /api/v1/admin/policy-acknowledgements      → admin.get_policy_acknowledgements [@Roles(ORG_ADMIN)]
   GET    /api/v1/admin/audit-logs                   → admin.get_audit_logs [@Roles(ORG_ADMIN)]
   GET    /api/v1/admin/audit-logs/:id               → admin.get_audit_log [@Roles(ORG_ADMIN)]
   GET    /api/v1/admin/agent-installations          → admin.list_installations [@Roles(ORG_ADMIN)]
   DELETE /api/v1/admin/agent-installations/:id      → admin.deregister_installation [@Roles(ORG_ADMIN)]
   GET    /api/v1/super-admin/organizations          → super.list_orgs [@Roles(SUPER_ADMIN)]
   PUT    /api/v1/super-admin/organizations/:id      → super.update_org [@Roles(SUPER_ADMIN)]
   GET    /api/v1/super-admin/system/stats           → super.get_system_stats [@Roles(SUPER_ADMIN)]
   POST   /api/v1/super-admin/agent-versions         → super.publish_agent_version [@Roles(SUPER_ADMIN)]
```

---

## PHASE 11 — WS-GATEWAY (Port 3011)

---

### TASK 11.1 — WebSocket Gateway: Real-Time Event Hub

```
Implement ws-gateway — NestJS WebSocket Gateway using Socket.io adapter.
This service subscribes to NATS events from ALL microservices and broadcasts to Socket.io rooms.

1. Setup:
   pnpm add @nestjs/websockets @nestjs/platform-socket.io socket.io
   
   apps/ws-gateway/src/main.ts:
   const app = await NestFactory.create(AppModule);
   app.useWebSocketAdapter(new IoAdapter(app));
   await app.listen(3011);

2. AppGateway (apps/ws-gateway/src/app.gateway.ts):

   @WebSocketGateway({ cors: { origin: process.env.ALLOWED_ORIGINS, credentials: true } })
   export class AppGateway implements OnGatewayConnection, OnGatewayDisconnect {

     @WebSocketServer() server: Server;

     async handleConnection(client: Socket):
     - Extract token from client.handshake.auth.token
     - Send NATS request: auth.validate_token { token }
     - If invalid: client.emit('error', 'UNAUTHORIZED'); client.disconnect(); return
     - On success: client.data = { userId, orgId, role }
     - Join rooms: client.join(`org:${orgId}`)
     -             client.join(`user:${userId}`)
     - If role is MANAGER: client.join(`manager:${userId}`)
     - Store in Redis: SET socket_user:{userId} {socketId} EX 86400

     handleDisconnect(client: Socket):
     - DEL socket_user:{client.data.userId} from Redis

3. NATS Event Subscribers (use @EventPattern in a separate NatsController):

   Create apps/ws-gateway/src/nats-bridge.controller.ts:

   @EventPattern('employee.checked_in')
   onCheckedIn(data): this.server.to(`org:${data.orgId}`).emit('employee:checkin', data)

   @EventPattern('employee.checked_out')
   onCheckedOut(data): this.server.to(`org:${data.orgId}`).emit('employee:checkout', data)

   @EventPattern('employee.status')
   onStatus(data): this.server.to(`org:${data.orgId}`).emit('employee:status', data)

   @EventPattern('task.status_changed')
   onTaskStatus(data): this.server.to(`project:${data.projectId}`).emit('task:status_changed', data)

   @EventPattern('task.comment_added')
   onComment(data): this.server.to(`project:${data.projectId}`).emit('task:comment_added', data)

   @EventPattern('task.assigned')
   onAssigned(data): this.server.to(`user:${data.assigneeId}`).emit('task:assigned', data)

   @EventPattern('kpi.alert_triggered')
   onKpiAlert(data): this.server.to(`manager:${data.managerId}`).emit('kpi:alert', data)

   @EventPattern('report.export_ready')
   onExportReady(data): this.server.to(`user:${data.userId}`).emit('report:export_ready', data)

   @EventPattern('notification.created')
   onNotification(data): this.server.to(`user:${data.userId}`).emit('notification:new', data)

   @EventPattern('policy.updated')
   onPolicyUpdated(data): this.server.to(`org:${data.orgId}`).emit('policy:updated', data.newPolicy)

4. Client room join event (allow clients to subscribe to project rooms):
   @SubscribeMessage('join_project')
   handleJoinProject(@ConnectedSocket() client: Socket, @MessageBody() projectId: string):
   - Validate user is project member via NATS call: project.check_membership { projectId, userId }
   - client.join(`project:${projectId}`)
   - return { success: true }

5. ws-gateway AppModule:
   - Import NATS ClientModule (to receive events from other services)
   - Import Redis (for socket tracking)
   - Register NatsController as a NATS microservice hybrid app:
       app.connectMicroservice({ transport: Transport.NATS, options: { servers: [NATS_URL] } })
       await app.startAllMicroservices()
```

---

## PHASE 12 — TESTING

---

### TASK 12.1 — Unit Tests: auth-svc Core Services

```
Write Jest unit tests for auth-svc critical paths.
File: apps/auth-svc/src/auth.service.spec.ts

Test suite: AuthService.login()

Test 1 — successful login returns token pair:
- Mock AuthUserRepo.findOne to return { id, email, password_hash, status: 'active', mfa_enabled: false }
- Mock PasswordService.verifyPassword to return true
- Mock TokenService.generateTokenPair to return { access_token, refresh_token, expires_in }
- Call authService.login({ email, password }, { ip, userAgent })
- Expect result to have keys: access_token, refresh_token, expires_in, user
- Expect user.email to match input email

Test 2 — wrong password throws INVALID_CREDENTIALS:
- Mock verifyPassword to return false
- Expect login to throw RpcException with error code INVALID_CREDENTIALS

Test 3 — suspended account throws ACCOUNT_SUSPENDED:
- Mock findOne to return user with status: 'suspended'
- Expect login to throw RpcException with ACCOUNT_SUSPENDED

Test 4 — MFA enabled returns mfa_required:
- Mock user with mfa_enabled: true
- Mock verifyPassword to return true
- Expect result to deep equal { status: 'mfa_required', mfa_token: expect.any(String) }

Test 5 — TokenService.rotateRefreshToken reuse attack:
- Mock findOne to return token that IS revoked (revoked_at is set)
- Expect revokeAllUserTokens to be called
- Expect throw with TOKEN_REUSE_DETECTED

Test suite: MfaService
Test 6 — valid TOTP code returns true
Test 7 — invalid TOTP code returns false
Test 8 — expired code (outside ±1 window) returns false

Test suite: PasswordService
Test 9 — hashPassword produces bcrypt hash that verifyPassword accepts
Test 10 — different password fails verifyPassword

Run: pnpm --filter auth-svc test --coverage
Expected coverage: >80% on auth.service.ts, token.service.ts, mfa.service.ts
```

---

### TASK 12.2 — Integration Tests: Gateway API Routes

```
Write e2e/integration tests for the API Gateway using Jest + supertest.
File: apps/gateway/test/auth.e2e-spec.ts

Setup:
- Use @nestjs/testing TestingModule
- Mock all NATS ClientProxy services using jest.fn() and mockReturnValue
- Do NOT connect to real NATS — use in-memory mock clients

Test: POST /api/v1/auth/login (success)
- Mock authClient.send('auth.login') to return observable of { access_token, refresh_token, ... }
- POST /api/v1/auth/login with { email: 'test@test.com', password: 'password123' }
- Expect status 200
- Expect body.success === true
- Expect body.data.access_token to be defined

Test: POST /api/v1/auth/login (validation failure)
- POST with { email: 'not-an-email', password: 'short' }
- Expect status 400
- Expect body.success === false
- Expect body.error.code === 'VALIDATION_ERROR'
- Expect body.error.details to contain field errors for email and password

Test: POST /api/v1/auth/login (rate limit exceeded after 10 rapid requests)
- Send 11 POST requests in quick succession
- Expect the 11th to return status 429
- Expect body.error.code === 'RATE_LIMIT_EXCEEDED'

Test: GET /api/v1/users (requires MANAGER role)
- Mock JWT with role: 'employee'
- GET /api/v1/users with Authorization: Bearer {token}
- Expect status 403

Test: GET /api/v1/users (MANAGER role succeeds)
- Mock JWT with role: 'manager'
- Mock userClient.send('user.find_all') to return paginated result
- Expect status 200 with data array

Test: Response envelope validation
- Every success response must have: { success: true, data: ..., request_id: ... }
- Every error response must have: { success: false, error: { code, message, request_id } }

Write equivalent e2e tests for:
- apps/gateway/test/tasks.e2e-spec.ts (test state machine enforcement)
- apps/gateway/test/work-sessions.e2e-spec.ts (test check-in/out flow)
```

---

### TASK 12.3 — Task State Machine: Comprehensive Tests

```
Write unit tests for task-svc state machine logic.
File: apps/task-svc/src/task.service.spec.ts

Test all valid transitions:
- todo → in_progress: allowed for any member, emits 'task.started'
- in_progress → review: allowed for assignee, emits 'task.in_review'
- in_progress → done: allowed for manager, emits 'task.completed'
- review → in_progress: allowed for reviewer, emits 'task.rejected'
- review → done: allowed for manager, emits 'task.completed'
- done → in_progress: allowed ONLY for manager, emits 'task.reopened'
- any → cancelled: allowed ONLY for manager, emits 'task.cancelled'

Test all INVALID transitions throw INVALID_STATE_TRANSITION:
- todo → review: should throw
- todo → done: should throw
- cancelled → todo: should throw (terminal state)
- cancelled → in_progress: should throw
- cancelled → done: should throw

Test role restrictions:
- done → in_progress attempted by employee: should throw FORBIDDEN
- any → cancelled attempted by employee: should throw FORBIDDEN

Test NATS events emitted:
- For each valid transition: verify the correct NATS event is emitted using jest.spyOn
- Verify ws-gateway broadcast event 'task.status_changed' is always emitted

Test TaskHistory creation:
- For every status change: verify a TaskHistory record is created with field_name='status', correct old_value, new_value, changed_by

Test task.completed event:
- Verify time-svc receives 'task.started' NATS event when todo→in_progress
- Verify time-svc receives session close data when *→done
```

---

## PHASE 13 — PRODUCTION READINESS

---

### TASK 13.1 — Environment Config + Validation

```
Set up proper environment configuration with validation for all microservices.

1. Install: pnpm add @nestjs/config joi

2. Create a validated config schema for each service.
   Example for auth-svc (apps/auth-svc/src/config/config.schema.ts):

   import * as Joi from 'joi';
   export const configValidationSchema = Joi.object({
     NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
     NATS_URL: Joi.string().required(),
     AUTH_DB_URL: Joi.string().required(),
     REDIS_URL: Joi.string().required(),
     JWT_PRIVATE_KEY: Joi.string().required(),
     JWT_PUBLIC_KEY: Joi.string().required(),
     MFA_ENCRYPTION_KEY: Joi.string().min(32).required(),
     BCRYPT_ROUNDS: Joi.number().default(12),
   });

3. Register in AppModule:
   ConfigModule.forRoot({
     isGlobal: true,
     validationSchema: configValidationSchema,
     validationOptions: { abortEarly: false },
   })

4. Create config schemas for ALL 11 services with their specific required env vars.
   If any required env var is missing: app fails to start immediately with clear error message.

5. Create apps/gateway/src/config/config.schema.ts with ALL service URLs and JWT public key.

6. Update all services to use ConfigService instead of process.env directly:
   constructor(private configService: ConfigService) {}
   const dbUrl = this.configService.get<string>('AUTH_DB_URL');
```

---

### TASK 13.2 — Health Checks + Graceful Shutdown

```
Add health checks and graceful shutdown to all services.

1. Install: pnpm add @nestjs/terminus

2. For each microservice — add HealthModule:
   @Controller('health')
   export class HealthController {
     constructor(private health: HealthCheckService, private db: TypeOrmHealthIndicator) {}

     @Get()
     @HealthCheck()
     check() {
       return this.health.check([
         () => this.db.pingCheck('database'),
       ]);
     }
   }

3. Gateway health check also checks all downstream services via NATS ping:
   @Get('health')
   async gatewayHealth() {
     const services = ['auth', 'user', 'project', 'task', 'time', 'agent', 'screenshot', 'report', 'notif', 'admin'];
     const results = await Promise.allSettled(services.map(s =>
       firstValueFrom(this.clients[s].send(`${s}.ping`, {}).pipe(timeout(2000)))
     ));
     return { status: 'ok', services: results.map((r, i) => ({ name: services[i], status: r.status })) }
   }

4. Add @MessagePattern('*.ping') handler to every microservice returning { status: 'ok', service: 'auth-svc', timestamp: Date.now() }

5. Graceful shutdown in every main.ts:
   app.enableShutdownHooks();
   process.on('SIGTERM', async () => {
     console.log('SIGTERM received — starting graceful shutdown');
     await app.close();
     process.exit(0);
   });

6. TypeORM graceful close: ensure all in-flight DB queries complete before shutdown.
```

---

### TASK 13.3 — Logging + Distributed Tracing

```
Implement structured logging with request correlation across all microservices.

1. Install: pnpm add winston nest-winston

2. Create shared logger config in libs/shared/src/logger/logger.module.ts:
   WinstonModule.forRoot({
     transports: [
       new winston.transports.Console({
         format: winston.format.combine(
           winston.format.timestamp(),
           winston.format.json(),
         ),
       }),
     ],
   })

3. Every log entry MUST include:
   { timestamp, level, service, requestId, userId?, orgId?, message, ...metadata }

4. Gateway RequestIdInterceptor:
   - Generate UUID v4 on every incoming request
   - Set as X-Request-ID response header
   - Store in AsyncLocalStorage for propagation to NATS calls
   - Include requestId in all outgoing NATS message payloads

5. All microservices extract requestId from NATS payload and include in logs.

6. Log levels:
   - ERROR: all RpcExceptions, unhandled exceptions, DB errors
   - WARN: rate limit hits, invalid tokens, failed login attempts, retry attempts
   - INFO: request received, service started, session check-in/out, task status changes
   - DEBUG: NATS message patterns received, cache hits/misses (dev only)

7. Never log: passwords, JWT tokens, MFA secrets, screenshot contents, credit card numbers
   Add log sanitizer: remove keys matching /password|secret|token|key|hash|mfa/ from logged objects

8. Production log aggregation:
   Add console transport that outputs JSON (ready for Datadog/CloudWatch/Grafana Loki ingestion)
```

---

### TASK 13.4 — Database Migrations Strategy

```
Set up TypeORM migration infrastructure for all 10 databases.

1. Install: pnpm add typeorm-extension

2. Create migration scripts for each service. Example for auth-svc:
   apps/auth-svc/src/migrations/1700000001_CreateAuthTables.ts:

   export class CreateAuthTables1700000001 implements MigrationInterface {
     async up(queryRunner: QueryRunner): Promise<void> {
       await queryRunner.query(`CREATE TYPE user_role AS ENUM ('super_admin','org_admin','manager','employee')`);
       await queryRunner.query(`CREATE TYPE user_status AS ENUM ('active','inactive','invited','suspended')`);
       await queryRunner.query(`
         CREATE TABLE users (
           id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           email VARCHAR(255) UNIQUE NOT NULL,
           password_hash VARCHAR(255) NOT NULL,
           role user_role NOT NULL DEFAULT 'employee',
           status user_status NOT NULL DEFAULT 'invited',
           mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
           mfa_secret VARCHAR(100),
           invitation_token VARCHAR(255),
           invitation_expires TIMESTAMPTZ,
           last_login_at TIMESTAMPTZ,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         )
       `);
       await queryRunner.query(`CREATE INDEX idx_users_email ON users(email)`);
       // ... create refresh_tokens, mfa_secrets, password_reset_tokens tables
     }
     async down(queryRunner: QueryRunner): Promise<void> {
       await queryRunner.query(`DROP TABLE IF EXISTS users CASCADE`);
       await queryRunner.query(`DROP TYPE IF EXISTS user_role`);
       // ...
     }
   }

3. Add to package.json scripts for each service:
   "migration:generate:auth": "typeorm migration:generate -d apps/auth-svc/src/data-source.ts",
   "migration:run:auth": "typeorm migration:run -d apps/auth-svc/src/data-source.ts",
   "migration:revert:auth": "typeorm migration:revert -d apps/auth-svc/src/data-source.ts"

4. Create data-source.ts for each service (used by CLI):
   export const AppDataSource = new DataSource({
     type: 'postgres',
     url: process.env.AUTH_DB_URL,
     entities: ['apps/auth-svc/src/entities/*.ts'],
     migrations: ['apps/auth-svc/src/migrations/*.ts'],
   });

5. Migration for ALL 10 databases — write them based on rwptms_schema.sql already generated.
6. Run migrations in order, never use synchronize:true in production.
7. All migrations must have reversible down() methods.
```

---

### TASK 13.5 — Final: Makefile + README

```
Create the project root Makefile and README.md with all commands to run the project.

Makefile targets:
  make install      → pnpm install
  make infra-up     → docker-compose up -d (start postgres, nats, redis, minio)
  make infra-down   → docker-compose down
  make migrate      → run migrations for all 10 databases in parallel
  make dev          → start all 12 services concurrently with pnpm --filter
  make dev-gateway  → start only the gateway (for API testing)
  make test         → pnpm test (all services)
  make test:e2e     → pnpm test:e2e (all services)
  make build        → pnpm build (all services)
  make lint         → pnpm lint (all services)
  make generate-keys → openssl genrsa -out private.pem 2048 && openssl rsa -in private.pem -pubout -out public.pem

README.md sections:
  1. System Overview — what RWPTMS is, what it does
  2. Architecture Diagram (ASCII) — 11 microservices, API Gateway, NATS, Redis, PostgreSQL
  3. Prerequisites — Node.js v20, pnpm, Docker, Docker Compose
  4. Quick Start (5 steps):
      git clone ...
      pnpm install
      cp .env.example .env  (edit with your values)
      make infra-up && make migrate
      make dev
  5. Service Port Map table — all 12 services and their ports
  6. API Base URL — http://localhost:3000/api/v1
  7. Key Endpoints table — most important routes with auth requirements
  8. Environment Variables — full table with description and example values
  9. Database Strategy — each service owns its schema, no cross-DB joins
  10. Running Tests — unit, e2e, coverage commands
  11. Adding a New Microservice — step-by-step guide
  12. Production Deployment Notes — Docker, env vars, health checks, migrations
```

---

## QUICK REFERENCE

### Task Execution Order

| Phase | Task | Service | Est. Time |
|-------|------|---------|-----------|
| 0 | 0.1 — Monorepo scaffold | All | 30 min |
| 0 | 0.2 — Docker Compose | Infra | 20 min |
| 0 | 0.3 — Shared library | libs/shared | 45 min |
| 1 | 1.1 — auth-svc entities | auth-svc | 30 min |
| 1 | 1.2 — auth-svc services | auth-svc | 60 min |
| 1 | 1.3 — auth-svc NATS controller | auth-svc | 45 min |
| 1 | 1.4 — Gateway auth routes | gateway | 45 min |
| 2 | 2.1 — user-svc entities | user-svc | 30 min |
| 2 | 2.2 — user-svc services | user-svc | 60 min |
| 3 | 3.1 — project-svc full | project-svc | 60 min |
| 4 | 4.1 — task-svc + state machine | task-svc | 90 min |
| 5 | 5.1 — time-svc full | time-svc | 75 min |
| 6 | 6.1 — agent-svc ingestion | agent-svc | 75 min |
| 7 | 7.1 — screenshot-svc pipeline | screenshot-svc | 60 min |
| 8 | 8.1 — report-svc + scheduler | report-svc | 90 min |
| 9 | 9.1 — notif-svc + webhooks | notif-svc | 75 min |
| 10 | 10.1 — admin-svc + audit | admin-svc | 60 min |
| 11 | 11.1 — ws-gateway | ws-gateway | 60 min |
| 12 | 12.1–12.3 — Tests | All | 120 min |
| 13 | 13.1–13.5 — Production | All | 90 min |

### NATS Service Tokens (inject in Gateway)
```
AUTH_SERVICE, USER_SERVICE, PROJECT_SERVICE, TASK_SERVICE,
TIME_SERVICE, AGENT_SERVICE, SCREENSHOT_SERVICE,
REPORT_SERVICE, NOTIF_SERVICE, ADMIN_SERVICE
```

### NATS Queue Groups (prevent duplicate processing)
```
Each service subscribes with queue group = service name
e.g.: options: { servers: [NATS_URL], queue: 'auth-svc' }
```

### Port Map
```
3000 → gateway (public)     3006 → agent-svc
3001 → auth-svc             3007 → screenshot-svc
3002 → user-svc             3008 → report-svc
3003 → project-svc          3009 → notif-svc
3004 → task-svc             3010 → admin-svc
3005 → time-svc             3011 → ws-gateway
4222 → NATS                 6379 → Redis
9000 → MinIO                5433-5442 → PostgreSQL (per service)
```

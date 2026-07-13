# Flutter Mobile — Phased Implementation Plan

Step-by-step plan for building the Taskio Flutter mobile app against the RWPTMS backend.  
**Start here** before opening any feature module.

---

## Before you write code

### Prerequisites

| Item | Action |
|------|--------|
| Backend running | Gateway on `:3000`, WS on `:3011` (see repo `docker-compose` or local `npm run start`) |
| Test org + user | Create via `POST /v1/auth/register` or use existing workspace |
| API base URL | Dev: `http://<LAN-IP>:3000/v1` — **not** `localhost` on a physical device |
| OpenAPI | `GET http://localhost:3000/api/docs-json` for live contract |
| Entitlements | Ensure test org has `core.pm`, `hr.attendance`, `core.chat` on plan (or trial) |

### Create the Flutter project (Day 1)

```bash
flutter create taskio_mobile
cd taskio_mobile
```

**Add dependencies first:**

```yaml
# pubspec.yaml
dependencies:
  dio: ^5.4.0
  flutter_secure_storage: ^9.0.0
  json_annotation: ^4.8.1
  flutter_riverpod: ^2.4.0
  go_router: ^13.0.0
  cached_network_image: ^3.3.0
  intl: ^0.19.0

dev_dependencies:
  build_runner: ^2.4.0
  json_serializable: ^6.7.0
```

**Folder structure** (create empty folders on day 1):

```
lib/
├── core/api/          # ApiClient, TokenStorage, ApiResponse
├── core/theme/        # Material 3 theme
├── core/router/       # go_router routes
├── features/auth/
├── features/home/
├── features/profile/
└── main.dart
```

---

## Phase overview

```
Phase 0  Foundation        ← START HERE (week 1)
Phase 1  Auth & shell       (week 1–2)
Phase 2  Home & time        (week 2–3)
Phase 3  Tasks & projects   (week 3–5)
Phase 4  Notifications      (week 5)
Phase 5  Real-time + chat   (week 6–7)
Phase 6  Meetings           (week 7–8)
Phase 7  Notion             (week 8–9)
Phase 8  Polish & extras    (week 9+)
```

| Phase | Goal | Ship criteria |
|-------|------|---------------|
| **0** | App boots, calls API | Health check + error envelope works |
| **1** | User can log in | Login → home shell with profile |
| **2** | Daily work loop | Check-in/out + dashboard |
| **3** | Task management | My tasks + kanban + detail |
| **4** | Stay informed | Notification bell + center |
| **5** | Team communication | Channels, DMs, typing |
| **6** | Video calls | Join meeting via LiveKit |
| **7** | Docs workspace | Notion pages + todos |
| **8** | Production ready | Settings, support, compliance |

---

## Phase 0 — Foundation (START HERE)

**Duration:** 2–3 days  
**Docs:** [00-SHARED-SETUP.md](./00-SHARED-SETUP.md)

### What to build

| # | Task | File |
|---|------|------|
| 1 | `ApiResponse`, `PaginationMeta`, `ApiException` | `lib/core/api/api_response.dart` |
| 2 | `TokenStorage` (secure storage) | `lib/core/api/token_storage.dart` |
| 3 | `ApiClient` with Dio + auth interceptor + refresh | `lib/core/api/api_client.dart` |
| 4 | Material 3 `AppTheme` (light + dark) | `lib/core/theme/app_theme.dart` |
| 5 | `AsyncStateView` (loading / error / empty) | `lib/core/widgets/async_state_view.dart` |
| 6 | Env config (`API_BASE`, `WS_URL`) | `lib/core/config/env.dart` |

### Verify Phase 0

```dart
// Temporary smoke test in main.dart
final client = ApiClient(
  baseUrl: 'http://192.168.1.10:3000/v1',
  tokenStorage: TokenStorage(),
);
// After login token saved:
final me = await client.get('/auth/me', parser: (j) => j);
print(me);
```

### Checklist

- [ ] Dio sends `Authorization: Bearer` when token exists
- [ ] 401 triggers refresh → retry once
- [ ] `ApiException` parses `error.code` and `error.message`
- [ ] Theme applied in `MaterialApp`
- [ ] App runs on Android emulator + physical device with LAN IP

**Do not start feature screens until Phase 0 is done.**

---

## Phase 1 — Auth & app shell

**Duration:** 4–5 days  
**Docs:** [apps/auth-svc.md](./apps/auth-svc.md), [apps/user-svc.md](./apps/user-svc.md)

### Models to create

| Model | File |
|-------|------|
| `LoginRequest`, `TokenPair` | `features/auth/models/auth_models.dart` |
| `LoginMfaRequired`, `LoginOrgSelection`, `OrgMembership` | same |
| `UserProfile`, `Organization`, `MeResponse` | `features/user/models/user_models.dart` |

Run: `dart run build_runner build`

### API services

| Service | Endpoints |
|---------|-----------|
| `AuthApi` | login, refresh, logout, memberships, switch-org, mfa/challenge |
| `UserApi` | getMe, updateMe, orgPeers |

### Screens (in order)

| Order | Screen | Route | Priority |
|-------|--------|-------|----------|
| 1 | `LoginScreen` | `/login` | **Must** |
| 2 | `MfaChallengeScreen` | `/mfa` | Must (if org uses MFA) |
| 3 | `OrgPickerScreen` | `/select-org` | Must (multi-org users) |
| 4 | `AppShell` | `/` | **Must** — bottom nav placeholder |
| 5 | `ProfileScreen` | `/profile` | Should |
| 6 | `ForgotPasswordScreen` | `/forgot-password` | Could (MVP+) |

### Router logic

```
App start
  → token exists? GET /auth/me
      → success → AppShell
      → 401 → LoginScreen
  → no token → LoginScreen

Login success
  → save access_token + refresh_token
  → navigate AppShell
```

### App shell (bottom nav — empty tabs OK for now)

| Tab | Label | Phase |
|-----|-------|-------|
| 0 | Home | Phase 2 |
| 1 | Tasks | Phase 3 |
| 2 | Time | Phase 2 |
| 3 | Chat | Phase 5 |
| 4 | More | Profile, settings |

### Checklist

- [ ] Login with email/password works
- [ ] MFA flow works (`status: mfa_required`)
- [ ] Org picker works (`status: org_selection_required`)
- [ ] Token refresh on expired access token
- [ ] Logout clears storage → LoginScreen
- [ ] Profile shows name, email, avatar placeholder
- [ ] `GET /auth/me` loads org name in AppBar

---

## Phase 2 — Home dashboard & time

**Duration:** 5–7 days  
**Docs:** [apps/report-svc.md](./apps/report-svc.md), [apps/time-svc.md](./apps/time-svc.md)

### Why this phase is second

Employees open the app daily to **check in** and see **today's summary**. This is the core HR loop before project management.

### Models

| Model | Module |
|-------|--------|
| `EmployeeDashboard`, `WeeklyProductivityPoint` | report-svc |
| `WorkSession`, `TodaySummary`, `SessionValidation` | time-svc |
| `CheckinRequest`, `StartBreakRequest` | time-svc |

### API services

| Service | Key endpoints |
|---------|---------------|
| `DashboardApi` | `GET /dashboard/employee` |
| `TimeApi` | validate, checkin, checkout, summary/today, break start/end, timeline |

### Screens

| Screen | APIs | Widgets |
|--------|------|---------|
| `HomeDashboardScreen` | dashboard + session validate | `StatCard`, `ProductivitySparkline`, quick actions |
| `TimeHomeScreen` | summary/today, session/validate | `SessionStatusCard`, `ProductivityRing` |
| `TimelineScreen` | `GET /time/timeline` | `TimelineItemTile` |

### Critical flow (from [15-agent-flutter-session-startup.md](../api/15-agent-flutter-session-startup.md))

```
App open (authenticated)
  → GET /time/session/validate
      → active: true  → show "Check Out" + break button
      → active: false → show "Check In"

Check In  → POST /time/checkin { timezone, lat?, lng? }
Check Out → POST /time/checkout
```

### Checklist

- [ ] Home shows active hours + tasks done today
- [ ] Check-in button creates session
- [ ] Check-out completes session
- [ ] Break start/end works
- [ ] Session state persists across app restart
- [ ] GPS permission requested only if org requires location
- [ ] Timezone from `GET /auth/me` → `user.timezone`

---

## Phase 3 — Tasks & projects

**Duration:** 7–10 days  
**Docs:** [apps/task-svc.md](./apps/task-svc.md), [apps/project-svc.md](./apps/project-svc.md)  
**Entitlement:** `core.pm`

### Models

| Model | Module |
|-------|--------|
| `Task`, `TaskComment`, `CreateTaskRequest`, `ChangeStatusRequest` | task-svc |
| `Project`, `ProjectStats`, `KanbanColumn`, `KanbanTask` | project-svc |

### API services

| Service | Key endpoints |
|---------|---------------|
| `TaskApi` | list, getById, create, updateStatus, comments, stats |
| `ProjectApi` | list, kanban, overview, reorder (via tasks) |

### Screens (build in this order)

| Order | Screen | Why first |
|-------|--------|-----------|
| 1 | `MyTasksScreen` | Highest daily use — assigned tasks |
| 2 | `TaskDetailScreen` | Read + comment |
| 3 | `ProjectListScreen` | Pick a project |
| 4 | `KanbanBoardScreen` | Visual board (horizontal scroll) |
| 5 | `CreateTaskSheet` | Quick create from + button |
| 6 | `TaskSearchScreen` | `GET /search?q=` (report-svc) |

### Kanban mobile UX

- One column visible at a time, swipe horizontally between columns
- Long-press card → drag within column → `PATCH /tasks/:id/reorder`
- Tap card → `TaskDetailScreen`
- Pull-to-refresh on board

### Checklist

- [ ] My tasks list with pagination
- [ ] Task detail: title, status, priority, description, comments
- [ ] Change status from detail screen
- [ ] Add comment
- [ ] Project list with progress %
- [ ] Kanban loads columns + cards
- [ ] Create task from project context
- [ ] Priority chip colors match design tokens
- [ ] Handle 403 when org lacks `core.pm`

---

## Phase 4 — Notifications

**Duration:** 3–4 days  
**Docs:** [apps/notif-svc.md](./apps/notif-svc.md)

### Models

`AppNotification`, `NotificationPreferences`

### Screens

| Screen | Description |
|--------|-------------|
| `NotificationBell` | AppBar icon + unread badge |
| `NotificationCenterScreen` | Paginated list, mark read |
| `NotificationPrefsScreen` | Toggle categories (settings) |

### API

| Endpoint | Use |
|----------|-----|
| `GET /notifications/unread-count` | Badge on bell |
| `GET /notifications` | List |
| `PATCH /notifications/:id/read` | Tap to read |
| `POST /notifications/mark-all-read` | AppBar action |

### Deep links

| `referenceType` | Navigate |
|-----------------|----------|
| `task` | `/tasks/:referenceId` |
| `channel` | `/chat/:referenceId` |
| `meeting` | `/meetings/:referenceId` |

### Checklist

- [ ] Unread count on AppBar bell
- [ ] Notification list with read/unread styling
- [ ] Tap navigates to correct screen
- [ ] Mark all read works
- [ ] Preferences screen saves toggles

> **Note:** Socket.IO `notification:new` comes in Phase 5. Until then, poll unread count on app resume.

---

## Phase 5 — Real-time & chat

**Duration:** 7–10 days  
**Docs:** [apps/ws-gateway.md](./apps/ws-gateway.md), [apps/comm-svc.md](./apps/comm-svc.md)  
**Entitlements:** `core.chat`, `collab.voice` (voice optional)

### Build order within phase

| Step | What | Doc |
|------|------|-----|
| 5a | `SocketService` connect on login | ws-gateway |
| 5b | Wire `notification:new` → badge update | ws-gateway + notif-svc |
| 5c | Channel list + chat screen | comm-svc |
| 5d | Typing indicators + read receipts | ws-gateway |
| 5e | Voice join (LiveKit) | comm-svc |
| 5f | `issue:updated` on kanban | ws-gateway + task-svc |

### Models

`Channel`, `ChatMessage`, `ChannelMessagesPage`, `VoiceJoinResponse`

### Screens

| Screen | APIs + WS |
|--------|-----------|
| `ChannelListScreen` | `GET /channels` |
| `ChatScreen` | messages + `channel:join` + `message:new` |
| `NewDmScreen` | `GET /users/org-peers`, `GET /channels/dm/:id` |
| `VoiceRoomSheet` | `POST /voice/:roomId/join` + LiveKit |

### Add package

```yaml
socket_io_client: ^2.0.3
livekit_client: ^2.0.0   # Phase 5e only
```

### Checklist

- [ ] Socket connects with JWT in `auth.token`
- [ ] Reconnect after token refresh
- [ ] Channel list with unread counts
- [ ] Send/receive messages in real time
- [ ] Cursor pagination for message history
- [ ] Typing indicator
- [ ] DM creation from org peers
- [ ] File upload message (optional)
- [ ] Voice join + mute/leave (if `collab.voice`)

---

## Phase 6 — Meetings

**Duration:** 5–7 days  
**Docs:** [apps/meeting-svc.md](./apps/meeting-svc.md)  
**Entitlement:** `collab.meetings`

### Models

`Meeting`, `MeetingParticipant`, `CreateMeetingRequest`, `MeetingJoinResponse`

### Screens

| Screen | Description |
|--------|-------------|
| `MeetingsListScreen` | Upcoming / past tabs |
| `MeetingDetailScreen` | Info + join button |
| `MeetingLobbyScreen` | Passcode entry |
| `MeetingRoomScreen` | LiveKit grid + controls |
| `CreateMeetingSheet` | Schedule new meeting |

### Checklist

- [ ] List upcoming meetings
- [ ] Join with passcode when required
- [ ] LiveKit audio/video works
- [ ] Leave meeting → `POST /meetings/:id/leave`
- [ ] Host can end meeting
- [ ] Add to device calendar (optional)

---

## Phase 7 — Notion workspace

**Duration:** 7–10 days  
**Docs:** [apps/notion-svc.md](./apps/notion-svc.md)  
**Entitlement:** `workspace.notion`

### Models

`NotionPageSummary`, `NotionPageDetail`, `NotionBlockNode`, `CreateNotionPageRequest`

### Screens

| Screen | Description |
|--------|-------------|
| `NotionSidebarScreen` | Page tree |
| `NotionPageScreen` | Block renderer |
| `NotionKanbanScreen` | Todo list kanban view |
| `SharePageSheet` | Public share link |

### Checklist

- [ ] Page tree with folders
- [ ] Render paragraph, headings, todos, dividers
- [ ] Toggle todo → batch save blocks
- [ ] Create new page
- [ ] Kanban view for `todo_list` pages
- [ ] Image upload in editor

---

## Phase 8 — Polish & extras

**Duration:** ongoing  
**Docs:** support, compliance, billing, admin stubs

### Settings / More tab

| Item | Doc | Role |
|------|-----|------|
| Profile | user-svc | all |
| Notification preferences | notif-svc | all |
| Sessions | auth-svc | all |
| Org switcher | auth-svc | multi-org |
| Privacy / data export | compliance-svc | all |
| Support tickets | support-svc | view all, create org_admin |
| Plan info | billing-svc | org_admin |
| Change password | auth-svc | all |

### Agent background (optional)

If org uses `monitor.agent`:

- [ ] `AgentService` heartbeat + batch after check-in
- See [apps/agent-svc.md](./apps/agent-svc.md)

### Production checklist

- [ ] App icons + splash screen
- [ ] Error tracking (Sentry / Firebase Crashlytics)
- [ ] FCM push for notifications (bridge with backend)
- [ ] Biometric unlock (local_auth + stored refresh token)
- [ ] Offline banner when no network
- [ ] iOS App Store / Play Store signing
- [ ] Environment flavors: `dev`, `staging`, `prod`

---

## What to skip for MVP

| Module | Reason |
|--------|--------|
| platform-svc | Internal admin only |
| screenshot-svc | Desktop agent only |
| admin-svc audit logs | Web manager portal |
| Voice (Phase 5e) | Ship chat first, voice later |
| Notion (Phase 7) | Ship after core PM + chat |
| Agent background | Only if productivity monitoring required |

### MVP = Phases 0–4

A shippable v1 includes:

1. Login + profile  
2. Check-in/out + home dashboard  
3. My tasks + task detail  
4. Project list + basic kanban  
5. Notification center  

**Estimated MVP:** 4–6 weeks (1 developer)

### Full app = Phases 0–8

**Estimated full:** 10–14 weeks (1 developer)

---

## Daily workflow (recommended)

```
Morning
  1. Pick current phase task from checklist above
  2. Read the matching apps/*.md doc
  3. Create models → run build_runner
  4. Create API service → test with Postman or unit test
  5. Build screen → wire Riverpod provider
  6. Manual test on device
  7. Check off checklist item
```

---

## Phase → doc quick map

| Phase | Read these docs |
|-------|-----------------|
| 0 | [00-SHARED-SETUP.md](./00-SHARED-SETUP.md) |
| 1 | [auth-svc.md](./apps/auth-svc.md), [user-svc.md](./apps/user-svc.md) |
| 2 | [report-svc.md](./apps/report-svc.md), [time-svc.md](./apps/time-svc.md) |
| 3 | [task-svc.md](./apps/task-svc.md), [project-svc.md](./apps/project-svc.md) |
| 4 | [notif-svc.md](./apps/notif-svc.md) |
| 5 | [ws-gateway.md](./apps/ws-gateway.md), [comm-svc.md](./apps/comm-svc.md) |
| 6 | [meeting-svc.md](./apps/meeting-svc.md) |
| 7 | [notion-svc.md](./apps/notion-svc.md) |
| 8 | [support-svc.md](./apps/support-svc.md), [compliance-svc.md](./apps/compliance-svc.md), [billing-svc.md](./apps/billing-svc.md) |

---

## First 3 days — exact tasks

### Day 1
- [ ] `flutter create taskio_mobile`
- [ ] Add pubspec dependencies
- [ ] Implement `TokenStorage`, `ApiResponse`, `ApiClient`
- [ ] `AppTheme` + `MaterialApp`
- [ ] Confirm API call to backend works

### Day 2
- [ ] Auth models + `AuthApi`
- [ ] `LoginScreen` UI
- [ ] Login → save tokens → navigate to placeholder home
- [ ] Handle login errors (`UNAUTHORIZED`, `RATE_LIMIT_EXCEEDED`)

### Day 3
- [ ] User models + `UserApi`
- [ ] `GET /auth/me` on app start (auth guard)
- [ ] `AppShell` with bottom navigation (5 tabs, empty bodies)
- [ ] `ProfileScreen` read-only
- [ ] Logout button

**After Day 3 you have Phase 1 complete. Start Phase 2 (time + dashboard).**

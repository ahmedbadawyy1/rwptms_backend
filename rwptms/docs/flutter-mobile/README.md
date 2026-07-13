# Flutter Mobile Integration Guide

Complete backend integration documentation for building the **RWPTMS / Taskio** Flutter mobile app against the NestJS gateway.

> **Start here:** [01-IMPLEMENTATION-PLAN.md](./01-IMPLEMENTATION-PLAN.md) — phased build plan, checklists, and what to code first (Phase 0 → 8).

Each microservice has its own guide with:

- Dart models (`json_serializable`)
- API service layer
- Request / response examples
- UI screens and modern Material 3 widgets
- Real-time (Socket.IO / LiveKit) where applicable

---

## Base URLs

| Environment | REST API | WebSocket |
|-------------|----------|-----------|
| Production | `https://api.taskio.digital/v1` | `wss://ws.taskio.digital` |
| Local dev | `http://localhost:3000/v1` | `http://localhost:3011` |

**Auth header (all protected routes):**

```http
Authorization: Bearer <access_token>
Content-Type: application/json
```

**Optional mobile org hint on login:**

```http
X-Workspace-Slug: acme-inc
```

---

## Response envelope

Every REST response uses the same shape:

```json
{
  "success": true,
  "data": { },
  "meta": { "page": 1, "limit": 25, "total": 100, "totalPages": 4, "hasNext": true, "hasPrev": false },
  "request_id": "uuid"
}
```

Errors:

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Human-readable message",
    "details": { },
    "feature": "core.chat",
    "upgradeUrl": "https://..."
  }
}
```

See [00-SHARED-SETUP.md](./00-SHARED-SETUP.md) for the shared `ApiClient`, token storage, and error handling.

---

## App module index

| Service | Mobile guide | Primary mobile screens |
|---------|--------------|------------------------|
| **Implementation plan** | [01-IMPLEMENTATION-PLAN.md](./01-IMPLEMENTATION-PLAN.md) | Phases 0–8, MVP scope, day-by-day start |
| **Shared setup** | [00-SHARED-SETUP.md](./00-SHARED-SETUP.md) | API client, auth, navigation |
| **auth-svc** | [apps/auth-svc.md](./apps/auth-svc.md) | Login, MFA, org picker, sessions |
| **user-svc** | [apps/user-svc.md](./apps/user-svc.md) | Profile, teams, org peers |
| **task-svc** | [apps/task-svc.md](./apps/task-svc.md) | My tasks, task detail, comments |
| **project-svc** | [apps/project-svc.md](./apps/project-svc.md) | Project list, kanban board |
| **time-svc** | [apps/time-svc.md](./apps/time-svc.md) | Check-in/out, breaks, leave |
| **agent-svc** | [apps/agent-svc.md](./apps/agent-svc.md) | Activity sync (background) |
| **comm-svc** | [apps/comm-svc.md](./apps/comm-svc.md) | Channels, DMs, voice |
| **notif-svc** | [apps/notif-svc.md](./apps/notif-svc.md) | Notification center, badges |
| **meeting-svc** | [apps/meeting-svc.md](./apps/meeting-svc.md) | Schedule, join, lobby |
| **notion-svc** | [apps/notion-svc.md](./apps/notion-svc.md) | Docs, todo lists, kanban |
| **support-svc** | [apps/support-svc.md](./apps/support-svc.md) | Support tickets |
| **report-svc** | [apps/report-svc.md](./apps/report-svc.md) | Dashboard, search, activity |
| **ws-gateway** | [apps/ws-gateway.md](./apps/ws-gateway.md) | Socket.IO real-time |
| **billing-svc** | [apps/billing-svc.md](./apps/billing-svc.md) | Plan info (read-only) |
| **screenshot-svc** | [apps/screenshot-svc.md](./apps/screenshot-svc.md) | N/A — desktop agent only |
| **admin-svc** | [apps/admin-svc.md](./apps/admin-svc.md) | Manager audit (limited) |
| **compliance-svc** | [apps/compliance-svc.md](./apps/compliance-svc.md) | GDPR export (settings) |
| **platform-svc** | [apps/platform-svc.md](./apps/platform-svc.md) | N/A — internal admin only |

---

## Recommended Flutter project structure

```
lib/
├── core/
│   ├── api/
│   │   ├── api_client.dart
│   │   ├── api_response.dart
│   │   └── token_storage.dart
│   ├── auth/
│   │   └── auth_repository.dart
│   ├── realtime/
│   │   └── socket_service.dart
│   └── theme/
│       └── app_theme.dart
├── features/
│   ├── auth/
│   ├── home/
│   ├── tasks/
│   ├── projects/
│   ├── time/
│   ├── chat/
│   ├── notifications/
│   ├── meetings/
│   └── notion/
└── main.dart
```

**Packages:**

| Package | Purpose |
|---------|---------|
| `dio` | HTTP client with interceptors |
| `flutter_secure_storage` | Token persistence |
| `json_annotation` + `json_serializable` | Models |
| `riverpod` or `bloc` | State management |
| `socket_io_client` | Real-time events |
| `livekit_client` | Voice + meetings |
| `go_router` | Navigation |
| `cached_network_image` | Avatars, attachments |

---

## Build order

See the full phased plan with checklists: **[01-IMPLEMENTATION-PLAN.md](./01-IMPLEMENTATION-PLAN.md)**

| Phase | Modules | Doc |
|-------|---------|-----|
| 0 | Foundation (ApiClient, theme) | 00-SHARED-SETUP |
| 1 | Auth + User + shell | auth-svc, user-svc |
| 2 | Home dashboard + Time | report-svc, time-svc |
| 3 | Tasks + Projects | task-svc, project-svc |
| 4 | Notifications | notif-svc |
| 5 | Real-time + Chat | ws-gateway, comm-svc |
| 6 | Meetings | meeting-svc |
| 7 | Notion workspace | notion-svc |
| 8 | Polish + extras | support, compliance, billing |

**MVP = Phases 0–4** (~4–6 weeks). **Full app = Phases 0–8** (~10–14 weeks).

---

## Related docs

- Web frontend guides: [../frontend/apps/README.md](../frontend/apps/README.md)
- API contracts: [../api/](../api/)
- TypeScript types: [../api/frontend-types.ts](../api/frontend-types.ts)
- OpenAPI: `GET {gateway}/api/docs-json`
- Agent desktop startup: [../api/15-agent-flutter-session-startup.md](../api/15-agent-flutter-session-startup.md)

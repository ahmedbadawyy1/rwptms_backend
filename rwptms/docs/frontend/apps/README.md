# Per-Service Frontend Guides

Each microservice has **two documents**:

| File | Portal | URL | API base |
|------|--------|-----|----------|
| **`customer-portal.md`** | SaaS workspace (your customers) | `https://{slug}.taskio.digital` | `/v1/*` |
| **`platform-admin-portal.md`** | Taskio internal staff | `https://admin.taskio.digital` | `/v1/platform/*` |

If a service has **no** surface on one portal, that file states **N/A** and explains why.

**Request/response contracts:** See [api-reference/](../api-reference/) for endpoint-level body and `data` shapes. Per-service docs below cover UI routes and build order.

---

## Index

| Service | Customer SaaS | Platform admin |
|---------|---------------|----------------|
| [gateway](./gateway/) | [customer-portal](./gateway/customer-portal.md) | [platform-admin-portal](./gateway/platform-admin-portal.md) |
| [auth-svc](./auth-svc/) | [customer-portal](./auth-svc/customer-portal.md) | [platform-admin-portal](./auth-svc/platform-admin-portal.md) |
| [user-svc](./user-svc/) | [customer-portal](./user-svc/customer-portal.md) | [platform-admin-portal](./user-svc/platform-admin-portal.md) |
| [project-svc](./project-svc/) | [customer-portal](./project-svc/customer-portal.md) | [platform-admin-portal](./project-svc/platform-admin-portal.md) |
| [task-svc](./task-svc/) | [customer-portal](./task-svc/customer-portal.md) | [platform-admin-portal](./task-svc/platform-admin-portal.md) |
| [time-svc](./time-svc/) | [customer-portal](./time-svc/customer-portal.md) | [platform-admin-portal](./time-svc/platform-admin-portal.md) |
| [agent-svc](./agent-svc/) | [customer-portal](./agent-svc/customer-portal.md) | [platform-admin-portal](./agent-svc/platform-admin-portal.md) |
| [screenshot-svc](./screenshot-svc/) | [customer-portal](./screenshot-svc/customer-portal.md) | [platform-admin-portal](./screenshot-svc/platform-admin-portal.md) |
| [report-svc](./report-svc/) | [customer-portal](./report-svc/customer-portal.md) | [platform-admin-portal](./report-svc/platform-admin-portal.md) |
| [notif-svc](./notif-svc/) | [customer-portal](./notif-svc/customer-portal.md) | [platform-admin-portal](./notif-svc/platform-admin-portal.md) |
| [admin-svc](./admin-svc/) | [customer-portal](./admin-svc/customer-portal.md) | [platform-admin-portal](./admin-svc/platform-admin-portal.md) |
| [comm-svc](./comm-svc/) | [customer-portal](./comm-svc/customer-portal.md) | [platform-admin-portal](./comm-svc/platform-admin-portal.md) |
| [notion-svc](./notion-svc/) | [customer-portal](./notion-svc/customer-portal.md) | [platform-admin-portal](./notion-svc/platform-admin-portal.md) |
| [meeting-svc](./meeting-svc/) | [customer-portal](./meeting-svc/customer-portal.md) | [platform-admin-portal](./meeting-svc/platform-admin-portal.md) |
| [billing-svc](./billing-svc/) | [customer-portal](./billing-svc/customer-portal.md) | [platform-admin-portal](./billing-svc/platform-admin-portal.md) |
| [compliance-svc](./compliance-svc/) | [customer-portal](./compliance-svc/customer-portal.md) | [platform-admin-portal](./compliance-svc/platform-admin-portal.md) |
| [support-svc](./support-svc/) | [customer-portal](./support-svc/customer-portal.md) | [platform-admin-portal](./support-svc/platform-admin-portal.md) |
| [platform-svc](./platform-svc/) | [customer-portal](./platform-svc/customer-portal.md) | [platform-admin-portal](./platform-svc/platform-admin-portal.md) |
| [ws-gateway](./ws-gateway/) | [customer-portal](./ws-gateway/customer-portal.md) | [platform-admin-portal](./ws-gateway/platform-admin-portal.md) |

**Parent guides:** [../README.md](../README.md) · [../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md) · [../04-PLATFORM-ADMIN-USER-STORIES.md](../04-PLATFORM-ADMIN-USER-STORIES.md)

**Flutter mobile:** [../../flutter-mobile/README.md](../../flutter-mobile/README.md) — per-service Dart models, APIs, and UI widgets for the mobile app.

## Build priority (company portal)

| Phase | Services to implement | Doc |
|-------|----------------------|-----|
| **1 — Start here** | gateway, platform-svc | [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md) |
| **2** | billing-svc | [billing-svc/platform-admin-portal.md](./billing-svc/platform-admin-portal.md) |
| **3** | support-svc, compliance-svc, admin-svc (audit) | per-app specs |
| **4** | agent-svc, report-svc (ops tools) | per-app specs |
| **N/A** | project, task, user, time, comm, notion, meeting, notif, screenshot, ws-gateway | Feature overrides on tenant detail only |

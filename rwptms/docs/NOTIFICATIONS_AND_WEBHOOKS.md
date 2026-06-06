# Notifications and Webhooks — How They Work

This doc explains **notifications** (in-app + email) and **webhooks** in notif-svc: what they are, how they are triggered, and the end-to-end workflow.

---

## 1. Notifications (in-app + email)

### What they are

- **In-app notifications**: Records stored in the DB per user. The frontend calls the gateway (e.g. GET `/v1/notifications`) to list them. User can mark read, dismiss, or change preferences.
- **Email notifications**: Emails sent via the notif-svc (Handlebars templates + nodemailer) when certain events happen (e.g. invitation, task assigned, KPI alert).

### How they are triggered (events)

Other services **emit events over NATS**. The notif-svc **subscribes** to those events (`@EventPattern`) and then:

- Creates **in-app notifications** (if the user’s preferences allow),
- Sends **emails** (if preferences allow and we have an email),
- Optionally triggers **webhooks** (see below).

So: **event on NATS → notif-svc reacts → notifications / emails / webhooks**.

| Event (NATS)        | Who emits it        | What notif-svc does |
|---------------------|---------------------|----------------------|
| `user.invited`      | user-svc (invite)   | Send invitation email (link, org name, expiry). |
| `user.deactivated`  | user-svc (deactivate) | Send “account deactivated” email. |
| `task.created`      | task-svc (create task) | In-app “task assigned” for assignee; optional email; webhooks if `task_created`. |
| `task.updated`      | task-svc (update task) | Webhooks only (`task_updated`). |
| `task.completed`    | task-svc (complete) | Webhooks only (`task_completed`). |
| `task.comment_added`| task-svc (add comment) | In-app “New comment on task” for assignee/participants. |
| `task.overdue`      | report-svc (cron)   | In-app “Task overdue” for assignee and manager. |
| `kpi.alert_triggered`| report-svc (KPI)   | In-app KPI alert; optional email; webhooks (`kpi_breach`). |
| `report.export_ready`| report-svc (export done) | In-app “Report export ready”; webhooks (`report_ready`). |
| `leave.request_created` | time-svc (employee submits leave) | In-app + email to org managers/admins; links to leave review. |
| `leave.request_reviewed` | time-svc (manager approves/rejects leave) | In-app + email to the employee; includes reviewer name. |
| `leave.request_deleted` | time-svc (manager deletes employee leave) | In-app + email to the employee; includes who deleted it and leave dates. |
| `attendance.dispute_created` | time-svc (employee submits dispute) | In-app + email to org managers/admins; links to dispute review. |
| `attendance.dispute_reviewed` | time-svc (manager approves/rejects dispute) | In-app + email to the employee; includes reviewer name. |

### User preferences

Each user has **notification preferences** (stored in notif-svc):

- **Channels**: `emailEnabled`, `inAppEnabled`
- **Types**: `taskAssigned`, `taskOverdue`, `kpiBreach`, `reportReady`, `dailySummary`, etc.

Before creating an in-app notification or sending an email, notif-svc loads preferences and only acts if the user has that type and channel enabled.

### Flow (high level)

```
[Other service, e.g. task-svc]
    → emit('task.created', { taskId, assigneeId, orgId, ... })
         ↓
[NATS]
         ↓
[notif-svc] @EventPattern('task.created')
    → get assignee preferences
    → if inApp + taskAssigned: NotificationService.create(...)  → DB + emit('notification.created')
    → if email + taskAssigned: EmailService.sendTaskAssignedEmail(...)
    → if org has webhooks for task_created: WebhookService.deliverWebhook(...)
```

The frontend gets in-app notifications by calling the **gateway** (e.g. GET `/v1/notifications`, GET `/v1/notifications/unread-count`). The gateway sends **MessagePattern** requests to notif-svc over NATS; notif-svc reads from DB and returns the list/count.

---

## 2. Webhooks

### What a webhook is

A **webhook** is a **URL you register** so that when something happens in RWPTMS (e.g. “task created”, “report export ready”), the system **POSTs a JSON payload to that URL**. Your server can then react (e.g. sync to another system, send to Slack, run automation).

- **Per organization**: Each webhook is tied to an `organizationId`.
- **Events**: You choose which events the webhook listens to (e.g. `task_created`, `task_completed`, `report_ready`, `kpi_breach`, `test`).
- **Secret**: You provide a **secret**. The notif-svc signs every request with **HMAC-SHA256** using this secret so your server can verify the request really came from RWPTMS.

### What you configure (create webhook)

When you create a webhook (e.g. POST `/v1/notifications/webhooks`), you send:

- **name**: Label (e.g. “Slack integration”).
- **url**: Full URL that will receive POST (e.g. `https://your-server.com/rwptms-events`).
- **secret**: A string only you and RWPTMS know (used for signing).
- **events**: Array of event names, e.g. `["task_created", "task_completed", "report_ready"]`.

The **secret is stored encrypted** (AES-256-GCM) in the DB. It is only decrypted when sending a request, to compute the signature.

### What your server receives (HTTP request)

For each delivery, your endpoint receives an **HTTP POST** with:

- **Body**: JSON payload for that event (e.g. `{ "taskId": "...", "projectId": "...", "orgId": "...", ... }`).
- **Headers**:
  - `Content-Type: application/json`
  - `X-RWPTMS-Event`: event name (e.g. `task_created`, `report_ready`, `test`).
  - `X-RWPTMS-Delivery`: unique delivery ID (for idempotency/debugging).
  - `X-RWPTMS-Signature`: `sha256=<hmac_hex>`. HMAC is over the **raw body string** (same as you receive).

**Verification on your side**: Compute `HMAC-SHA256(secret, rawBody)` and compare with the value in `X-RWPTMS-Signature` (after the `sha256=` prefix). If they match, the request is authentic.

### Supported webhook events

| Event name       | When it fires                          |
|------------------|----------------------------------------|
| `task_created`   | Task created (task-svc emits `task.created`). |
| `task_updated`   | Task updated (`task.updated`).          |
| `task_completed` | Task completed (`task.completed`).     |
| `report_ready`   | Report export finished (`report.export_ready`). |
| `kpi_breach`     | KPI alert triggered (`kpi.alert_triggered`). |
| `test`           | Manual “Send test webhook” from the API. |

### Workflow (from event to your URL)

1. **Event happens** (e.g. task created in task-svc).
2. **task-svc** emits `task.created` on NATS with `orgId`, `taskId`, etc.
3. **notif-svc** receives it (`@EventPattern('task.created')`).
4. For that **org**, notif-svc loads all **active** webhooks that have `task_created` in their `events` list.
5. For each such webhook, it calls **WebhookService.deliverWebhook(webhookId, 'task_created', payload)**.
6. **deliverWebhook**:
   - Decrypts the webhook secret.
   - Builds the JSON payload and computes **HMAC-SHA256(secret, payloadString)**.
   - POSTs to the webhook **url** with headers `X-RWPTMS-Signature`, `X-RWPTMS-Event`, `X-RWPTMS-Delivery`.
   - Saves a **WebhookDelivery** row (event, payload, HTTP status, response snippet, attempt count).
7. If the POST **fails** (network error or non-2xx):
   - A **retry job** is added to a **BullMQ queue** with backoff (e.g. 0, 5 min, 30 min, 2 h, 24 h), up to **5 attempts**.
   - After 5 failures, the webhook is **deactivated** (`isActive = false`).
8. You can **list deliveries** (GET `/v1/notifications/webhooks/:id/deliveries`) and **retry** a failed delivery (POST `/v1/notifications/deliveries/:id/retry`).

So: **NATS event → notif-svc → find webhooks for org + event → POST to each URL with signature → store delivery → retry on failure**.

---

## 3. Summary diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  Other services (task-svc, user-svc, report-svc, …)                          │
│  emit events on NATS: task.created, user.invited, report.export_ready, …    │
└─────────────────────────────────────┬───────────────────────────────────────┘
                                      │ NATS
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  notif-svc                                                                  │
│  • EventPattern handlers                                                     │
│  • NotificationService → in-app notifications (DB) + notification.created    │
│  • EmailService → send email (Handlebars + nodemailer)                       │
│  • WebhookService → POST to registered URLs with HMAC signature              │
│                     → BullMQ for retries on failure                          │
└─────────────────────────────────────┬─────────────────────────────────────┘
                                      │
          ┌───────────────────────────┼───────────────────────────┐
          ▼                           ▼                           ▼
   In-app list/count            User’s email inbox         Your webhook URL
   (Gateway → notif-svc         (SMTP)                     (POST + X-RWPTMS-*)
    MessagePattern)
```

**API (gateway)**  
The user/frontend talks to the **gateway** (JWT). The gateway sends **MessagePattern** requests to notif-svc (LIST, MARK_READ, DISMISS, GET_PREFERENCES, UPDATE_PREFERENCES, GET_UNREAD_COUNT, and all webhook CRUD + test + deliveries + retry). So “notification” and “webhook” **management** is done via gateway; the **delivery** (emails and HTTP POSTs) is done inside notif-svc when events occur.

---

## 4. How to test

### Prerequisites

1. **Run services** (from `rwptms` folder):
   - Infra: `docker compose up -d postgres-auth postgres-users nats redis` (and Redis for notif-svc BullMQ).
   - Apps: `npm run build` then `npm run start:all`, or at least: **gateway**, **notif-svc**, **auth-svc**, **user-svc**. To trigger notifications you also need **task-svc** (and optionally **report-svc**).
2. **Base URL**: Gateway at `http://localhost:3000` (set `baseUrl` in Postman if different).

### Test notifications (Postman)

1. **Import** the collection: `postman/Notification-APIs.postman_collection.json`.
2. **Login**: Run **Auth → Login**. Use a real user (e.g. the one you use in the app). The test script saves `accessToken`; other requests use it automatically.
3. **Call notification APIs** (all use JWT):
   - **Get unread count** — GET `/v1/notifications/unread-count`
   - **List notifications** — GET `/v1/notifications?page=1&limit=20` (optionally `unreadOnly=true`)
   - **Get preferences** — GET `/v1/notifications/preferences`
   - **Update preferences** — PATCH `/v1/notifications/preferences` with body e.g. `{ "emailEnabled": true, "inAppEnabled": true, "taskAssigned": true }`
   - **Mark as read** — PATCH `/v1/notifications/:id/read` (set `notificationId` from List, or in collection variables)
   - **Mark all as read** — POST `/v1/notifications/mark-all-read`
   - **Dismiss** — PATCH `/v1/notifications/:id/dismiss`

### Trigger in-app notifications (so List shows something)

Notifications appear when **events** are emitted. Easiest ways:

- **Task assigned**: In Postman (Task collection) or app: **create a task** and set **assignee** to the same user you logged in as. That emits `task.created` → notif-svc creates an in-app "New task assigned" for the assignee. Then **List notifications** again to see it.
- **Task comment**: Add a comment on a task where you're assignee or participant → `task.comment_added` → "New comment on task".
- **Report export**: Request a report export (Report APIs); when the job finishes, report-svc emits `report.export_ready` → "Report export ready" in-app.

So: **do the action (create task as assignee, add comment, export report)** → then **GET /v1/notifications** to see the new items.

### Test webhooks (end-to-end)

1. **Get a public URL** that can receive POSTs (so notif-svc can reach it):
   - **webhook.site**: Open https://webhook.site and copy your unique URL (e.g. `https://webhook.site/abc-123-xyz`).
   - Or use **ngrok**: `ngrok http 3001` and use the HTTPS URL for your local server.
2. **Create webhook** (Postman): **POST /v1/notifications/webhooks** with body:
   ```json
   {
     "name": "Test webhook",
     "url": "https://webhook.site/YOUR-ID",
     "secret": "my-secret-key",
     "events": ["task_created", "task_completed", "report_ready", "test"]
   }
   ```
   The collection test script can save the returned `webhookId`.
3. **Send test webhook**: **POST /v1/notifications/webhooks/:id/test** (use `webhookId`). Check webhook.site (or your server) — you should see a POST with JSON body and headers `X-RWPTMS-Event: test`, `X-RWPTMS-Signature`, `X-RWPTMS-Delivery`.
4. **Trigger a real event** (optional): e.g. create or complete a task (with task-svc running). If the webhook has `task_created` or `task_completed`, notif-svc will POST to your URL with that event's payload.
5. **List deliveries**: **GET /v1/notifications/webhooks/:id/deliveries** — you'll see each attempt (status, response snippet). If one failed, copy its `id` into `deliveryId` and call **POST /v1/notifications/deliveries/:id/retry**.

### Test emails (optional)

Emails are sent when events fire and user preferences allow email (e.g. invitation, task assigned). Configure SMTP in notif-svc (e.g. MailHog for local: `docker compose up -d` and use MailHog's host/port in `.env`). Then:

- **Invite a user** (User/Team APIs) → triggers `user.invited` → invitation email.
- **Create a task** with yourself as assignee (and email enabled in preferences) → task-assigned email.

Check MailHog UI (e.g. http://localhost:8025) to see the emails.

### Quick checklist

| What you want to test | Steps |
|------------------------|--------|
| Notification APIs (list, read, dismiss, preferences) | Postman: Login → List notifications, Get preferences, Update preferences, Mark read, Dismiss. |
| In-app notifications appearing | Create a task with yourself as assignee → List notifications. |
| Webhook receives POST | webhook.site URL → Create webhook → Send test webhook → check webhook.site. |
| Webhook on real event | Create webhook with `task_created` → Create a task (task-svc up) → check webhook URL. |
| Deliveries and retry | List webhook deliveries → retry a failed delivery by id. |

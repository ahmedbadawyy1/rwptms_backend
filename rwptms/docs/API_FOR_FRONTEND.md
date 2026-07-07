# Using the RWPTMS API from the Frontend

> **Full integration handoff (recommended):** [docs/frontend/README.md](./frontend/README.md) — architecture, roles, customer portal, platform admin portal, and per-service guides under `docs/frontend/apps/`.

## Base URL and versioning

- **Base URL:** `http://localhost:3000` (or your gateway URL; ensure CORS allows your frontend origin).
- All API routes are under **`/v1`** (e.g. `/v1/auth/login`, `/v1/auth/me`).

## Authentication

1. **Login:** `POST /v1/auth/login` with body `{ "email": "...", "password": "..." }`.
2. Response includes `access_token` and `refresh_token`.
3. Send the access token on every protected request:
   - Header: `Authorization: Bearer <access_token>`.
4. When the access token expires, call `POST /v1/auth/refresh` with `{ "refresh_token": "<refresh_token>" }` to get a new pair.

If the login response has `status: "mfa_required"`, use the returned `mfa_token` with `POST /v1/auth/mfa/challenge` (code) or `POST /v1/auth/mfa/send-otp` (OTP) to complete login.

## Swagger UI (interactive docs)

- **URL:** `http://localhost:3000/api/docs`
- Use **Authorize** and paste your `access_token` (no "Bearer " prefix). All subsequent requests in the UI will send the token.
- You can try any endpoint and see request/response shapes.

## OpenAPI JSON (for codegen / types)

- **URL:** `http://localhost:3000/api/docs-json`
- Returns the full OpenAPI 3 spec. You can:
  - **Generate a typed API client:** e.g. `npx @openapitools/openapi-generator-cli generate -i http://localhost:3000/api/docs-json -g typescript-fetch -o ./src/api`
  - **Generate types only:** use tools that consume OpenAPI (e.g. openapi-typescript, or the generator with `--global-property modelsOnly`).
  - **Use from the app:** `fetch('http://localhost:3000/api/docs-json')` and pass the JSON to your codegen or validation.

Ensure the gateway is running and CORS is configured so your frontend origin can call both `/api/docs` and `/api/docs-json`.

## Response shape

Successful responses are wrapped as:

```json
{
  "data": { ... },
  "requestId": "uuid-optional"
}
```

Errors return an appropriate HTTP status and a body with `code` and `message` (and optionally `requestId`).

## Tags in Swagger

Endpoints are grouped by tag: **Auth**, **Users**, **Projects**, **Tasks**, **Time**, **Agent**, **App Classifications**, **Activity**, **Screenshots**, **Reports**, **Notifications**, **Admin**, **Super Admin**. Use these to navigate in the UI or to generate clients per domain.

---

## Request/response models (for frontend and Cursor)

- **Shared types (success, error, pagination):** [docs/api/00-common-types.md](./api/00-common-types.md)
- **TypeScript request/response interfaces:** [docs/api/frontend-types.ts](./api/frontend-types.ts) — copy into your frontend or point Cursor at it.
- **Per-domain endpoint docs (request + response for each route):**
  - [Auth](./api/01-auth.md) · [Users](./api/02-users.md) · [Projects](./api/03-projects.md) · [Tasks](./api/04-tasks.md) · [Time](./api/05-time.md) · [Agent](./api/06-agent.md) · [Screenshots](./api/07-screenshots.md) · [Reports](./api/08-reports.md) · [Notifications](./api/09-notifications.md) · [Admin](./api/10-admin.md) · [Super Admin](./api/11-super-admin.md) · [Communication (chat, voice, threads)](./api/26-communication-frontend-integration.md) · [Notion workspace](./api/28-notion-frontend-integration.md) · [Meetings](./api/31-meetings-frontend-integration.md)

---

## Pending invite lifecycle (frontend)

For users with `status: "invited"`:

- **Resend invite:** `POST /v1/users/:id/invite-resend`
- **Delete pending invite:** `DELETE /v1/users/:id/pending-invite`

Both are restricted to org admins/managers and are intended for invite management before acceptance.

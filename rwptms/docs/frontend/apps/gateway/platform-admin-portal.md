# gateway — Company Admin Portal (Detailed Spec)

**Epic:** E1 Shell (cross-cutting)  
**Phase:** 1 — implement before any feature page

**API contracts (request / response):** [api-reference/platform-admin-api.md](../../api-reference/platform-admin-api.md) · [05-API-REQUEST-RESPONSE-GUIDE.md](../../05-API-REQUEST-RESPONSE-GUIDE.md)

---

## 1. Role

The gateway is the **HTTP entry** for all admin portal API calls. The admin SPA never talks to microservices directly.

**Base URL:** `VITE_PLATFORM_API_URL` = `https://api.taskio.digital/v1/platform`

---

## 2. Platform API client (required first)

```typescript
// src/api/platformClient.ts
import axios, { AxiosError } from 'axios';

const STORAGE_ACCESS = 'platform_access_token';
const STORAGE_REFRESH = 'platform_refresh_token';

export const platformClient = axios.create({
  baseURL: import.meta.env.VITE_PLATFORM_API_URL,
  headers: { 'Content-Type': 'application/json' },
});

platformClient.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(STORAGE_ACCESS);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let refreshing: Promise<string> | null = null;

platformClient.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config;
    if (error.response?.status === 401 && original && !original.headers['X-Retry']) {
      if (!refreshing) {
        refreshing = refreshPlatformToken().finally(() => { refreshing = null; });
      }
      const newToken = await refreshing;
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
        original.headers['X-Retry'] = '1';
        return platformClient(original);
      }
      clearPlatformSession();
      window.location.href = '/login';
    }
    return Promise.reject(error);
  },
);

async function refreshPlatformToken(): Promise<string | null> {
  const refresh = sessionStorage.getItem(STORAGE_REFRESH);
  if (!refresh) return null;
  const { data } = await axios.post(
    `${import.meta.env.VITE_PLATFORM_API_URL}/auth/refresh`,
    { refreshToken: refresh },
  );
  const tokens = data.data ?? data;
  sessionStorage.setItem(STORAGE_ACCESS, tokens.accessToken);
  sessionStorage.setItem(STORAGE_REFRESH, tokens.refreshToken);
  return tokens.accessToken;
}
```

---

## 3. Response envelope parser

```typescript
interface PlatformEnvelope<T> {
  success?: boolean;
  data: T;
  meta?: { page?: number; perPage?: number; total?: number };
  requestId?: string;
}

interface PlatformError {
  success: false;
  error: { code: string; message: string; requestId?: string };
}

export function unwrap<T>(response: { data: PlatformEnvelope<T> }): T {
  return response.data.data;
}

export function getApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    return err.response?.data?.error?.message ?? err.message;
  }
  return 'Request failed';
}
```

---

## 4. Route → controller map

| Admin route | Gateway controller | Service |
|-------------|-------------------|---------|
| `/auth/*` | `platform-auth.controller` | platform-svc |
| `/stats`, `/audit-events`, `/operators`, `/agent-versions`, `/reports/backfill-daily` | `platform-admin.controller` | platform / agent / report |
| `/tenants/*` | `platform-tenants.controller` | platform-svc |
| `/plans`, `/features`, `/subscriptions`, overrides | `platform-plan-builder.controller` | billing-svc |
| `/analytics` | `platform-coupons.controller` (analytics) | billing-svc |
| `/coupons` | `platform-coupons.controller` | billing-svc |
| `/support/*` | `platform-support.controller` | support-svc |
| `/compliance/*` | `platform-compliance.controller` | compliance-svc |

---

## 5. Guards (what 403 means)

| Guard | When |
|-------|------|
| `PlatformAuthGuard` | Missing/invalid platform JWT |
| `PlatformRolesGuard` | `platform_support` on admin-only route |

Show toast: "You don't have permission" — do not expose raw stack traces.

---

## 6. App shell

```
┌──────────┬────────────────────────────────────┐
│ Sidebar  │  Header (operator email, logout)   │
│          ├────────────────────────────────────┤
│ Dashboard│                                    │
│ Tenants  │         <Outlet />                 │
│ Plans    │                                    │
│ Support  │                                    │
│ ...      │                                    │
└──────────┴────────────────────────────────────┘
```

### Protected route wrapper

```tsx
function PlatformProtectedRoute({ children, adminOnly = false }) {
  const session = usePlatformSession();
  if (!session) return <Navigate to="/login" />;
  if (adminOnly && session.role !== 'platform_admin') return <Forbidden />;
  return children;
}
```

---

## 7. Vite proxy (local dev)

```typescript
// vite.config.ts
server: {
  proxy: {
    '/v1': { target: 'http://localhost:3000', changeOrigin: true },
  },
},
```

Env: `VITE_PLATFORM_API_URL=http://localhost:3000/v1/platform`

---

## 8. Checklist

- [ ] `platformClient` with refresh interceptor
- [ ] Envelope unwrap helper
- [ ] Global error toast with `requestId`
- [ ] Protected routes + admin-only routes
- [ ] CORS: gateway allows `localhost:5174` and `admin.taskio.digital`
- [ ] Swagger for contract check: `/api/docs`

---

## 9. Do NOT use in admin portal

| Wrong | Correct |
|-------|---------|
| `/v1/auth/login` | `/v1/platform/auth/login` |
| Customer JWT | Platform JWT |
| `/v1/super-admin/*` | `/v1/platform/*` |

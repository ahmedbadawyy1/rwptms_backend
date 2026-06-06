# Frontend guide — Active login sessions (Profile Settings)

Use these APIs for **الجلسات النشطة** / **Cancel all sessions** in Profile Settings.

**Do not** use `POST /v1/auth/logout-all` for “cancel other sessions” — that logs out the **current** device too.

---

## 1. APIs

| Action | Method | Path |
|--------|--------|------|
| List sessions | `GET` | `/v1/auth/sessions?currentSessionId={id}` |
| Cancel all **other** sessions | `POST` | `/v1/auth/sessions/revoke-others` |
| Revoke one session | `DELETE` | `/v1/auth/sessions/{sessionId}?currentSessionId={id}` |
| Log out **everywhere** (incl. current) | `POST` | `/v1/auth/logout-all` |

All require `Authorization: Bearer <access_token>`.

---

## 2. Get current session id from refresh token

The refresh token JWT payload includes `jti` — that is the session row `id`:

```ts
function getCurrentSessionId(refreshToken: string): string | null {
  try {
    const payload = JSON.parse(atob(refreshToken.split('.')[1] ?? ''));
    return typeof payload.jti === 'string' ? payload.jti : null;
  } catch {
    return null;
  }
}
```

Store `access_token` and `refresh_token` together (same as login).

---

## 3. Load Active Sessions tab

```ts
const currentSessionId = getCurrentSessionId(refreshToken);

const res = await api.get('/v1/auth/sessions', {
  params: currentSessionId ? { currentSessionId } : undefined,
});

const sessions: AuthSession[] = res.data.data;
// Render ipAddress, userAgent, createdAt; badge "This device" when isCurrent
```

---

## 4. “إلغاء كافة الجلسات” button (fix for the bug)

```ts
async function cancelAllOtherSessions() {
  const refresh = auth.refreshToken;
  if (!refresh) {
    toast.error('Session expired — please sign in again');
    return;
  }

  const res = await api.post('/v1/auth/sessions/revoke-others', {
    refresh_token: refresh,
  });

  const { revokedCount } = res.data.data;
  toast.success(
    revokedCount > 0
      ? `تم إنهاء ${revokedCount} جلسة أخرى`
      : 'لا توجد جلسات أخرى نشطة',
  );

  // Stay logged in — do NOT clear tokens, do NOT navigate to /login
  await reloadSessions();
}
```

**Wrong (old behavior):**

```ts
await api.post('/v1/auth/logout-all'); // revokes current session too
clearAuth();
navigate('/login');
```

---

## 5. Revoke single session row

```ts
await api.delete(`/v1/auth/sessions/${sessionId}`, {
  params: { currentSessionId: getCurrentSessionId(refreshToken) },
});
toast.success('تم إنهاء الجلسة');
await reloadSessions();
```

Disable delete on the row where `isCurrent === true`.

---

## 6. Checklist

- [ ] Active Sessions tab calls `GET /v1/auth/sessions`
- [ ] “Cancel all sessions” calls `POST /v1/auth/sessions/revoke-others` with `refresh_token`
- [ ] On success: toast only — **no** redirect to `/login`
- [ ] `logout-all` reserved for explicit “sign out everywhere” (if offered)
- [ ] After token refresh, `currentSessionId` changes — re-read from new `refresh_token`

See also: [01-auth.md](./api/01-auth.md).

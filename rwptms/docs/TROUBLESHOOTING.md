# Troubleshooting Guide

## Document Information

| Field | Value |
|-------|-------|
| **System** | RWPTMS / Taskio |
| **Document Version** | 1.0 |
| **Date** | 13 July 2026 |

Use this guide for operational and end-user issue triage. Always capture `requestId` / `request_id` from API error payloads when escalating.

---

## 1. Authentication and Access

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Invalid email or password | Typo; wrong account | Use forgot-password; verify email |
| Account temporarily locked | ≥10 failed logins | Wait 30 minutes; then retry or reset password |
| `ACCOUNT_SUSPENDED` | User status not active | Org admin must reactivate |
| `NO_ORG_ACCESS` | No active memberships | Accept pending invite or contact admin |
| `org_selection_required` then failure | Expired `login_session` (~5 min) | Restart login |
| MFA code rejected | Clock skew; wrong factor; expired `mfa_token` | Sync device time; restart MFA challenge; use backup codes if issued |
| 401 after idle | Access token expired | Client should call `/auth/refresh`; re-login if refresh revoked |
| 401 on `/v1/platform/*` | Workspace JWT used | Log in via platform portal |
| 401 on customer APIs with platform token | Platform JWT used | Use workspace login |
| Invite accept succeeds but cannot enter app | Invite does not issue JWTs | Log in after accept |

---

## 2. Roles, Entitlements, and Missing Features

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Redirected away from `/admin/*` | Role is `employee` | Expected; use employee routes |
| Menu item missing after plan upgrade | Stale JWT entitlements | Refresh token / re-login |
| API `FEATURE_NOT_AVAILABLE` | Plan lacks feature key | Upgrade plan or request override from platform admin |
| Can view but not edit tasks | Project role `viewer` or missing capability | Request project membership role change |
| Billing page forbidden | Not `org_admin` | Ask organization admin |

---

## 3. Time and Attendance

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Cannot check in | Missing `hr.attendance`; already checked in; policy constraints | Verify entitlement; check existing open session; review location/work-mode policy |
| Break actions fail | No open session; break already open/closed | Check session state via `/time/sessions` or today summary |
| Task timer conflicts | Distinct from work session; task permissions | Ensure task capability `time:log` / membership |
| Leave/dispute not visible to manager | Wrong role; notification prefs | Confirm manager role; check notification center and email |

Path alias differences (`/break/start` vs `/breaks/start`): confirm client uses gateway-supported routes — **Requires Developer Confirmation** if errors persist.

---

## 4. Realtime, Chat, and Meetings

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Live team statuses stale | WS disconnected; wrong `VITE_RWPTMS_WS_URL` / CORS | Reconnect socket; verify ws-gateway and `WS_CORS_ORIGINS` |
| Messages not appearing live | Not joined to channel room | Ensure `channel:join`; refresh history via REST |
| Voice connects then drops | LiveKit credentials/URL; firewall UDP | Verify `LIVEKIT_*` env; open RTC port range |
| Guest cannot join meeting | Wrong join token; passcode; meeting ended | Regenerate link/passcode; confirm meeting still active |
| Camera/mic blocked | Browser permissions | Allow media access for the site |

---

## 5. Agent, Activity, and Screenshots

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Agent not listed | Registration failed; deregistered | Re-run agent register; check agent JWT/auth |
| No activity data | Agent offline; entitlement; session not synced | Heartbeat/session sync; verify `monitor.agent` |
| Screenshots empty | Policy disabled; entitlement; upload failure; storage down | Enable policy; check MinIO/S3; review agent upload errors |
| Cannot open thumbnail | Signed URL expired; storage ACL | Re-fetch via API; check `SCREENSHOT_SIGNING_KEY` / bucket |

---

## 6. Reports and Exports

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Empty personal report | No sessions/activity for period | Widen date range; confirm check-ins |
| Export stuck | Background job failure | Retry; watch for `report.export_ready` notification; check report-svc logs |
| Cannot export | Missing `reports.exports` | Upgrade plan |
| Manager cannot see user report | Insufficient role | Need manager/org_admin |

---

## 7. Billing and Stripe

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Checkout redirect fails | Stripe keys; webhook; plan not published | Verify Stripe env; publish plan from platform admin |
| Paid but features locked | Webhook not processed; JWT not refreshed | Confirm billing webhook; re-login |
| Coupon invalid | Expired offer; wrong code | Validate via `/billing/offers/validate` |

---

## 8. Backend / Infrastructure (operators)

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Service cannot start | Missing env; DB down; NATS auth | Check `.env`; `docker compose ps`; NATS credentials |
| Migration failure | DB URL wrong; dirty schema | Fix URL; inspect migration history; avoid `DATABASE_SYNC` in shared envs |
| Gateway 502 via Nginx | Upstream only on 127.0.0.1; container down | Check compose; Nginx upstream config |
| Emails not sending | SMTP misconfigured | Test SMTP; check notif-svc logs; MailHog in local |
| CORS errors | Origin not allowed | Set `CORS_BASE_HOST` / `ROOT_DOMAIN` (prod: `taskio.digital`, staging: `staging.taskio.digital`) or add exact origins to `CORS_ORIGINS`; recreate gateway |
| Search empty | Meilisearch down / not indexed | Verify Meilisearch in prod compose; reindex ops if available |

Useful commands:

```bash
pnpm docker:prod:logs
pnpm migrate:all
curl -I http://localhost:3000/api/docs
```

---

## 9. GDPR / Compliance

| Symptom | Possible causes | Solutions |
|---------|-----------------|-----------|
| Delete not completing | Awaiting platform approval; legal hold | Platform admin reviews `/compliance/deletions` |
| Export not downloadable | Job pending/failed; storage issue | Poll job status; check S3; wait for notification |

Exact job status enum values: see compliance-svc entities / `docs/compliance/data-deletion-matrix.md`.

---

## 10. Escalation Information Checklist

When contacting support or engineering, include:

1. Timestamp (UTC)
2. Organization slug / id (if known)
3. User email / role
4. Request ID from API error
5. Browser / agent version
6. Steps to reproduce
7. Screenshot of error UI (if any)

---

## 11. Related Documents

- [USER_GUIDE.md](./USER_GUIDE.md)
- [ADMIN_GUIDE.md](./ADMIN_GUIDE.md)
- [INSTALLATION_GUIDE.md](./INSTALLATION_GUIDE.md)
- `docs/RPC_ERROR_CONTRACT.md`
- `docs/deployment/ubuntu-production.md`

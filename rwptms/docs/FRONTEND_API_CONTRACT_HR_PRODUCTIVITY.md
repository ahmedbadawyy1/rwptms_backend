# Frontend API Contract - HR, Productivity, Monitoring

This document is a frontend-ready API contract for the unified HR + Productivity + Monitoring system.

All endpoints are served by gateway under:

- Base URL: `/v1`
- Auth: `Authorization: Bearer <access_token>`
- Content-Type: `application/json`

## Response Envelope

Gateway responses use a wrapped format from `wrapResponse(...)`.

Use this shape on frontend:

```json
{
  "success": true,
  "data": {},
  "meta": null,
  "requestId": "optional-request-id"
}
```

For paginated endpoints, `meta` is typically:

```json
{
  "total": 120,
  "page": 1,
  "limit": 20,
  "totalPages": 6,
  "hasNext": true,
  "hasPrev": false
}
```

---

## 1) Attendance + Check-In/Out

### POST `/time/checkin`

Start work session.

Request:

```json
{
  "timezone": "Africa/Cairo",
  "lat": 30.0444,
  "lng": 31.2357,
  "accuracyM": 12,
  "deviceInfo": "iPhone 15 / iOS 18",
  "force": false,
  "overrideReason": ""
}
```

Response `data` example:

```json
{
  "id": "session-uuid",
  "userId": "user-uuid",
  "organizationId": "org-uuid",
  "status": "active",
  "checkedInAt": "2026-04-15T07:05:11.000Z",
  "date": "2026-04-15",
  "shiftId": "shift-uuid",
  "shiftName": "General Shift",
  "isLate": false,
  "locationValidationStatus": "validated"
}
```

### POST `/time/checkout`

End active session.

Request:

```json
{
  "timezone": "Africa/Cairo",
  "lat": 30.0444,
  "lng": 31.2357,
  "accuracyM": 10,
  "deviceInfo": "iPhone 15 / iOS 18",
  "force": false
}
```

Response `data` example:

```json
{
  "id": "session-uuid",
  "status": "completed",
  "checkedOutAt": "2026-04-15T14:30:05.000Z",
  "totalSecs": 26700,
  "activeSecs": 18200,
  "idleSecs": 4300,
  "effectiveWorkSecs": 25200,
  "overtimeSeconds": 1800,
  "netOvertimeSeconds": 1200,
  "productivityPct": "80.89"
}
```

### GET `/time/checkin-requirements/me`

Get required location + policy context before check-in.

Query params:

- `date` (optional, `YYYY-MM-DD`)
- `timezone` (optional)

Response `data` example:

```json
{
  "date": "2026-04-15",
  "timezone": "Africa/Cairo",
  "shift": {
    "id": "shift-uuid",
    "name": "General Shift",
    "startTime": "09:00",
    "endTime": "17:00",
    "gracePeriodMins": 15
  },
  "workMode": {
    "id": "mode-policy-uuid",
    "mode": "office",
    "strictLocation": true
  },
  "locationRequirement": {
    "policyId": "location-policy-uuid",
    "name": "HQ Office",
    "enforceOnCheckin": true,
    "allowedLocationLat": 30.0444,
    "allowedLocationLng": 31.2357,
    "allowedRadiusKm": 2
  }
}
```

### GET `/time/session/validate`

Response `data`:

```json
{
  "active": true,
  "sessionId": "session-uuid",
  "userId": "user-uuid",
  "orgId": "org-uuid"
}
```

### GET `/time/sessions`

Query params:

- `startDate`, `endDate` (`YYYY-MM-DD`)
- `timezone`
- `page`, `limit`
- `userId` (manager/admin use)

Returns session list with pagination meta.

### GET `/time/timeline`

Query params:

- `workSessionId` (optional)
- `date` (optional)
- `timezone` (optional)

Returns session timeline (`work_session`, `break`, `task_session` items).

### GET `/time/summary/today`

Query: `timezone` (optional)

Returns today totals and compliance summary.

### GET `/time/attendance/me`

Query:

- `date` (optional)
- `timezone` (optional)

Returns compliance summary for one day.

---

## 2) Breaks + Task Timer

### POST `/time/break/start`

Request:

```json
{
  "breakType": "break"
}
```

### POST `/time/break/end`

No body required.

### GET `/time/breaks`

Query:

- `date` or (`startDate`, `endDate`)
- `page`, `limit`

Returns break history with pagination.

### Task timer endpoints

- `POST /time/task/:taskId/start`
- `POST /time/task/:taskId/pause`
- `POST /time/task/:taskId/resume`
- `POST /time/task/:taskId/stop`

Body examples:

```json
{ "notes": "Started analysis" }
```

```json
{ "notes": "Done for now" }
```

Alternative body-based endpoints:

- `POST /time/task-timer/start`
- `POST /time/task-timer/pause`
- `POST /time/task-timer/resume`
- `POST /time/task-timer/stop`

---

## 3) Shift Management (Manager/Admin)

### GET `/time/shifts`
### POST `/time/shifts`
### PATCH `/time/shifts/:id`
### DELETE `/time/shifts/:id`

Create request:

```json
{
  "name": "General Shift",
  "startTime": "09:00",
  "endTime": "17:00",
  "timezone": "Africa/Cairo",
  "expectedHours": 8,
  "gracePeriodMins": 15,
  "isActive": true
}
```

---

## 4) Shift Assignments (Manager/Admin)

### GET `/time/shift-assignments`

Query: `userId`, `teamId`

### POST `/time/shift-assignments`
### DELETE `/time/shift-assignments/:id`

Create request:

```json
{
  "shiftId": "shift-uuid",
  "targetUserId": "user-uuid",
  "teamId": "",
  "startDate": "2026-04-15",
  "endDate": null,
  "isActive": true
}
```

---

## 5) Location Policies (Manager/Admin)

### GET `/time/location-policies`
### POST `/time/location-policies`
### PATCH `/time/location-policies/:id`
### DELETE `/time/location-policies/:id`

Create request:

```json
{
  "name": "HQ Geofence",
  "targetUserId": "",
  "teamId": "team-uuid",
  "allowedLocationLat": 30.0444,
  "allowedLocationLng": 31.2357,
  "allowedRadiusKm": 2,
  "enforceOnCheckin": true,
  "enforceOnCheckout": false,
  "isActive": true
}
```

---

## 6) Work Mode Policies (Manager/Admin)

### GET `/time/work-mode-policies`
### POST `/time/work-mode-policies`
### PATCH `/time/work-mode-policies/:id`
### DELETE `/time/work-mode-policies/:id`

Create request:

```json
{
  "name": "Office Team Mode",
  "mode": "office",
  "targetUserId": "",
  "teamId": "team-uuid",
  "strictLocation": true,
  "strictTracking": true,
  "isActive": true
}
```

---

## 7) Leave Requests

### GET `/time/leave-requests`

Query:

- `userId` (manager/admin)
- `date`
- `status` (`pending|approved|rejected`)

### POST `/time/leave-requests`
### PATCH `/time/leave-requests/:id`
### DELETE `/time/leave-requests/:id`

Create request:

```json
{
  "startDate": "2026-04-20",
  "endDate": "2026-04-22",
  "type": "vacation",
  "reason": "Family travel",
  "dailyFraction": 1
}
```

Review/update request (manager/admin only):

```json
{
  "status": "approved",
  "managerNote": "Approved — team coverage confirmed",
  "dailyFraction": 1
}
```

Employee `reason` is set only on **POST** and **cannot** be changed via PATCH. Sending `reason` on PATCH returns `VALIDATION_ERROR`.

---

## 8) Holidays (Manager/Admin)

### GET `/time/holidays`

Query: `from`, `to`

### POST `/time/holidays`
### PATCH `/time/holidays/:id`
### DELETE `/time/holidays/:id`

Create request:

```json
{
  "date": "2026-04-25",
  "name": "National Holiday",
  "region": "EG",
  "isWorkingDay": false
}
```

---

## 9) Attendance Disputes

### GET `/time/disputes`

Query:

- `status`
- `date`
- `userId` (manager/admin view)

### POST `/time/disputes`

Request:

```json
{
  "date": "2026-04-15",
  "category": "wrong_location_rejection",
  "reason": "GPS drift caused false rejection",
  "workSessionId": "session-uuid"
}
```

### PATCH `/time/disputes/:id/review` (manager/admin)

Request:

```json
{
  "status": "approved",
  "managerNote": "Validated with logs"
}
```

### DELETE `/time/disputes/:id`

---

## 10) Offline Reconciliation

### POST `/time/reconcile/offline`

Request:

```json
{
  "workSessionId": "session-uuid",
  "syncStartedAt": "2026-04-15T10:00:00.000Z",
  "syncEndedAt": "2026-04-15T10:30:00.000Z",
  "recordsCount": 40,
  "clientClockDriftMs": 2500,
  "forceApply": false,
  "reason": "",
  "events": [
    { "type": "activity", "at": "2026-04-15T10:01:00.000Z" }
  ]
}
```

Response `data`:

```json
{
  "ok": true,
  "status": "applied",
  "reconciliationId": "reconcile-uuid",
  "reason": null
}
```

### GET `/time/reconcile/logs`

Query: `userId` (manager/admin)

---

## 11) Reports - Employee/Manager/Admin

### Core

- `GET /reports/me`
- `GET /reports/user/:userId` (manager/admin)
- `GET /reports/team/:teamId` (manager/admin)
- `GET /reports/org` (org admin)

Common query:

- `period` (`today|this_week|this_month|custom`)
- `startDate`, `endDate` (`custom`)
- `timezone`

### Compliance

- `GET /reports/compliance/me`
- `GET /reports/compliance/team/:teamId`
- `GET /reports/compliance/org`

### Explain Score

- `GET /reports/explain-score?date=2026-04-15`

Response `data` example:

```json
{
  "date": "2026-04-15",
  "score": 82.4,
  "confidence": "medium",
  "confidenceReasons": ["offline_sync_conflict"],
  "requiresHumanReview": true,
  "explanation": {
    "activePct": 75,
    "focusPct": 60,
    "taskEfficiencyPct": 90,
    "idlePenaltyPct": 8,
    "storyPointsCompleted": 9,
    "expectedStoryPoints": 10,
    "overtimeSecs": 1200,
    "target": {
      "id": "target-uuid",
      "period": "day",
      "expectedStoryPoints": 10,
      "expectedTasks": 6,
      "storyPointsPerformancePct": 90,
      "tasksPerformancePct": 83.33
    },
    "policySnapshot": {
      "attendanceStatus": "present",
      "expectedShiftSecs": 28800,
      "workMode": "office"
    },
    "fairnessFlags": ["idle_penalty_clamped"]
  },
  "text": "Your productivity = 82% | Active 75% | Focus 60% | Tasks 90% | Idle penalty -8%"
}
```

### Team benchmark + analytics

- `GET /reports/team-benchmark`
- `GET /reports/analytics/advanced`
- `GET /reports/comparison?userIds=u1,u2,u3` (manager/admin)

### Targets (manager/admin)

- `GET /reports/targets`
- `POST /reports/targets`

Upsert request:

```json
{
  "id": "",
  "teamId": "team-uuid",
  "targetUserId": "",
  "period": "day",
  "expectedStoryPoints": 10,
  "expectedTasks": 6,
  "effectiveFrom": "2026-04-15",
  "effectiveTo": null,
  "isActive": true
}
```

### App/activity drill-down (manager/admin)

- `GET /reports/apps/:userId`
- `GET /reports/timeline/:userId`
- `GET /reports/tasks/performance`

### Dashboard

- `GET /reports/manager-dashboard` (manager/admin)

---

## 12) Report Export (PDF/CSV Download)

### POST `/reports/export`

Body:

```json
{
  "format": "pdf"
}
```

Optional query filters:

- `startDate`
- `endDate`
- `period`

Response `data`:

```json
{
  "exportId": "export-uuid"
}
```

### GET `/reports/export/:exportId`

Check status:

```json
{
  "id": "export-uuid",
  "status": "ready",
  "format": "pdf",
  "downloadUrl": "/v1/reports/export/export-uuid/download"
}
```

### GET `/reports/export/:exportId/download`

Returns a downloadable URL payload:

```json
{
  "exportId": "export-uuid",
  "format": "pdf",
  "downloadUrl": "https://<storage-endpoint>/<bucket>/exports/reports/export-uuid.pdf",
  "expiresInSec": 86400
}
```

---

## 13) Common Error Model

Business errors are returned with:

```json
{
  "code": "LOCATION_OUT_OF_RANGE",
  "message": "Check-in not allowed outside assigned location range"
}
```

Common codes:

- `VALIDATION_ERROR`
- `FORBIDDEN`
- `NOT_FOUND`
- `ACTIVE_SESSION_EXISTS`
- `LOCATION_OUT_OF_RANGE`
- `SERVICE_UNAVAILABLE`

---

## 14) Frontend Integration Checklist

- Call `/time/checkin-requirements/me` before rendering check-in map UI.
- On check-in/out failure, read `code` and show specific UX for policy issues.
- For exports: `POST /reports/export` -> poll `/reports/export/:id` -> call `/reports/export/:id/download`.
- Use `confidence`, `confidenceReasons`, and `requiresHumanReview` from explain API to label score trust.
- For manager analytics screens, expect role-based redaction in sensitive activity/app payloads.

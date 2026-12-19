# Taskio Portal Redesign — Backend API Spec (Wired on Frontend)

All frontend API clients, TypeScript contracts, and React Query hooks for the endpoints below are **now wired and active** inside `rwptms-portal`, with graceful fallbacks on `404`/`501` so the portal keeps working seamlessly while the backend team implements each route.

All REST endpoints below are relative to `VITE_API_BASE_URL` (e.g. `https://<host>/v1`) and follow the standard `{ "data": ... }` response envelope (`IApiResponse<T>`).

---

## 1. Operations — Live Dashboard (`src/api/dashboard.ts` · `LiveDashboardPage.tsx`)

### 1.1 Historical Online-Count Sparkline
- **Endpoint:** `GET /v1/dashboard/live/history?hours=8&intervalMinutes=30&teamId=<optional>`
- **Frontend caller:** `getLiveOnlineHistory()`
- **Response (`200 OK`):**
  ```json
  {
    "data": {
      "points": [
        { "timestamp": "2026-12-18T08:00:00Z", "onlineCount": 14, "activeCount": 12 },
        { "timestamp": "2026-12-18T08:30:00Z", "onlineCount": 18, "activeCount": 16 }
      ]
    }
  }
  ```

### 1.2 Live "Ping" Nudge Action (`Needs attention`)
- **Endpoint:** `POST /v1/dashboard/live/ping`
- **Frontend caller:** `pingLiveEmployee()`
- **Request Body:**
  ```json
  { "userId": "uuid", "reason": "idle | agent_stopped | late", "message": "optional note" }
  ```
- **Response (`200 OK`):**
  ```json
  { "data": { "sent": true, "deliveredVia": ["desktop_agent", "notification"] } }
  ```

### 1.3 Productivity Breakdown Field on Manager Dashboard
- **Endpoint:** `GET /v1/reports/manager-dashboard` (existing endpoint)
- **Additional field inside `data`:**
  ```json
  {
    "breakdown": {
      "productiveSeconds": 142800,
      "neutralSeconds": 31200,
      "unproductiveSeconds": 11400
    }
  }
  ```

---

## 2. Operations — Disputes (`src/api/hrProductivity.ts` · `DisputeDetailDrawer.tsx`)

### 2.1 `"info_requested"` Dispute Review Status
- **Endpoint:** `PATCH /v1/time/disputes/:id/review` (existing endpoint)
- **Frontend caller:** `reviewDispute(id, { status: 'info_requested', managerNote })` (auto-falls back to `'under_review'` if backend returns `400`/`422` prior to enum update).
- **Change:** Add `'info_requested'` to `DisputeStatus` enum (`pending | under_review | info_requested | approved | rejected`) and notify the employee when set.

### 2.2 Server-Verified Activity Evidence
- **Endpoint:** `GET /v1/time/disputes/:id/evidence`
- **Frontend caller:** `getDisputeEvidence(disputeId)`
- **Response (`200 OK`):**
  ```json
  {
    "data": {
      "matched": true,
      "matchedActiveMinutes": 45,
      "screenshotCount": 6,
      "appSummary": ["VS Code", "Chrome"],
      "segments": [
        { "start": "2026-12-18T09:00:00Z", "end": "2026-12-18T11:30:00Z", "type": "active" },
        { "start": "2026-12-18T11:30:00Z", "end": "2026-12-18T12:00:00Z", "type": "idle" }
      ]
    }
  }
  ```

---

## 3. My Workspace — My Day (`src/api/workSessions.ts` · `EmployeeDashboard.tsx`)

### 3.1 Assigned Shift Schedule
- **Endpoint:** `GET /v1/time/my-shift`
- **Frontend caller:** `getMyShift()`
- **Response (`200 OK`):**
  ```json
  {
    "data": {
      "shiftName": "Standard Day Shift",
      "startTime": "09:00",
      "endTime": "17:00",
      "timezone": "Africa/Cairo",
      "weeklyTargetHours": 40
    }
  }
  ```

### 3.2 Intraday Timeline Segments on Current Session
- **Endpoint:** `GET /v1/time/current` (existing endpoint)
- **Additional optional field on `WorkSession`:**
  ```json
  {
    "segments": [
      { "kind": "focus | break | idle", "startedAt": "ISO", "endedAt": "ISO | null" }
    ]
  }
  ```

---

## 4. Delivery — Projects (`src/types/index.ts` · `ProjectsOverviewView.tsx`)

### 4.1 Project Health, Lead & Tracked Hours Summary
- **Endpoint:** `GET /v1/projects` (existing endpoint)
- **Additional optional fields per project row:**
  ```json
  {
    "health": "on_track | at_risk | off_track",
    "lead": { "id": "uuid", "firstName": "string", "lastName": "string", "avatarUrl": "string | null" },
    "loggedHours": 124.5,
    "budgetHours": 160
  }
  ```

---

## 5. Delivery — Boards / Kanban (`ProjectKanbanDnd.tsx` · `TaskCard.tsx`)

### 5.1 Column WIP Limits & Task Labels
- **Columns (`GET /v1/projects/:id/columns`, `PATCH /v1/projects/:id/columns/:colId`):** include optional `{ "wipLimit": 5 }`.
- **Tasks (`GET /v1/projects/:id/tasks`):** consistently return `tags: string[]` and support `?tag=...` filtering.

---

## 6. Delivery — Chat (`src/api/tasks.ts` · `MessageMarkdown.tsx`)

### 6.1 Lookup Task Card Preview by Issue Key
- **Endpoint:** `GET /v1/tasks/by-key/:issueKey`
- **Frontend caller:** `getTaskByKey(issueKey)` (hydrates inline `PER-214` task cards automatically!)
- **Response (`200 OK`):**
  ```json
  {
    "data": {
      "id": "uuid",
      "issueKey": "PER-214",
      "title": "Fix live dashboard sparkline",
      "status": "in_progress",
      "priority": "high",
      "projectId": "uuid"
    }
  }
  ```

### 6.2 Structured `@mention` Notifications
- **Endpoint:** `POST /v1/communication/channels/:id/messages` (existing endpoint)
- **Enhancement:** Accept optional `mentions?: string[]` (`userId[]` or handles) to trigger targeted mention notifications.

---

## 7. Taskio Meet (`src/features/meetings/api/meetingsApi.ts` · `MeetingTasksPanel.tsx` · `MeetingCaptionsOverlay.tsx`)

### 7.1 Meeting-Scoped Linked Tasks
- **Endpoints:**
  - `GET /v1/meetings/:id/tasks` -> `{ "data": MeetingLinkedTask[] }`
  - `POST /v1/meetings/:id/tasks` -> body `{ "taskId": "uuid" }` -> `{ "data": MeetingLinkedTask }`
- **Frontend callers:** `listMeetingTasks(meetingId)` & `linkMeetingTask(meetingId, taskId)`.

### 7.2 Live Captions Stream (LiveKit Data Channel)
- **Topic:** `"meeting.captions.v1"`
- **Frontend subscriber:** `MeetingCaptionsOverlay.tsx` (toggled via the `Captions` button in `RoomToolbar.tsx`).
- **UTF-8 JSON payload published by backend STT worker:**
  ```json
  {
    "participantIdentity": "user-uuid",
    "speakerName": "Ahmed Badawy",
    "text": "Let's ship the Q4 release tomorrow.",
    "isFinal": true,
    "language": "en",
    "ts": 1766064000000
  }
  ```

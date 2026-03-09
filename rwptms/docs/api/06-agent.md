# Agent API — Request & Response Models

Base path: **`/v1/agent`**. **Auth:** Bearer (same JWT as user; agent identifies as user).

---

## POST /v1/agent/register

**Request body:** `{ hostname?: string; agentVersion?: string }`

**Response:** `IApiResponse<{ installationId: string; config?: object }>`

---

## GET /v1/agent/config

**Response:** `IApiResponse<AgentConfig>`  
e.g. `{ screenshotIntervalMins, idleThresholdMins, trackWindowTitles, ... }`

---

## POST /v1/agent/session/sync

**Request body:** `{ sessionId?: string; checkInAt?: string; ... }` (reconcile with server).

**Response:** `IApiResponse<{ sessionId: string; workSession?: object }>`

---

## POST /v1/agent/activity/batch

**Request body:** `ActivityBatchRequest`

```ts
{
  sessionId: string;
  activities: Array<{
    timestamp: string;
    appName: string;
    windowTitle?: string;
    category?: string;
    durationSeconds?: number;
  }>;
}
```

**Response:** `IApiResponse<{ received: number }>`

---

## POST /v1/agent/heartbeat

**Request body:** `HeartbeatRequest`

```ts
{
  sessionId: string;
  status?: string;
  currentApp?: string;
  windowTitle?: string;
}
```

**Response:** `IApiResponse<{ ok: boolean }>`

# agent-svc — Flutter Mobile Integration

Background activity tracking: register agent, heartbeat, batch upload. Used alongside time-svc for productivity monitoring.

**Gateway prefix:** `/v1/agent`  
**Entitlement:** `monitor.agent`  
**Auth:** Bearer JWT (must include valid `orgId` claim)

---

## 1. Mobile integration pattern

The agent module runs as a **background service** (not a visible screen). Integrate into:

| Component | Responsibility |
|-----------|----------------|
| `AgentService` | Register, heartbeat loop, batch flush |
| `ActivityCollector` | App usage events (platform-specific) |
| `SessionSync` | Align with `time-svc` work session |

**Startup flow:**

```
1. User logs in → JWT stored
2. User checks in → workSessionId from time-svc
3. POST /agent/register → confirm tracking enabled
4. GET /agent/config → set intervals
5. Every 30s: POST /agent/activity/heartbeat
6. Every 120s: POST /agent/activity/batch
```

---

## 2. Dart models

```dart
enum ActivityType { active, idle }

@JsonSerializable()
class AgentRegisterRequest {
  final String? hostname;
  final String? agentVersion;

  AgentRegisterRequest({this.hostname, this.agentVersion});
  Map<String, dynamic> toJson() => _$AgentRegisterRequestToJson(this);
}

@JsonSerializable()
class AgentRegisterResponse {
  final String status;
  final String? workSessionId;

  AgentRegisterResponse({required this.status, this.workSessionId});
  factory AgentRegisterResponse.fromJson(Map<String, dynamic> json) =>
      _$AgentRegisterResponseFromJson(json);
}

@JsonSerializable()
class AgentConfig {
  final bool trackingEnabled;
  final int heartbeatIntervalSecs;
  final int batchFlushIntervalSecs;

  AgentConfig({
    required this.trackingEnabled,
    required this.heartbeatIntervalSecs,
    required this.batchFlushIntervalSecs,
  });

  factory AgentConfig.fromJson(Map<String, dynamic> json) =>
      _$AgentConfigFromJson(json);
}

@JsonSerializable()
class ActivityRecord {
  final String appName;
  final String? windowTitle;
  final String activityType;
  final String startedAt;
  final String? endedAt;
  final int? durationSecs;
  final int? sequenceNumber;
  final String? activeTabUrl;

  ActivityRecord({
    required this.appName,
    this.windowTitle,
    required this.activityType,
    required this.startedAt,
    this.endedAt,
    this.durationSecs,
    this.sequenceNumber,
    this.activeTabUrl,
  });

  Map<String, dynamic> toJson() => _$ActivityRecordToJson(this);
}

@JsonSerializable()
class ActivityBatchRequest {
  final String workSessionId;
  final String? agentTimestamp;
  final List<ActivityRecord> records;

  ActivityBatchRequest({
    required this.workSessionId,
    this.agentTimestamp,
    required this.records,
  });

  Map<String, dynamic> toJson() => _$ActivityBatchRequestToJson(this);
}

@JsonSerializable()
class HeartbeatRequest {
  final String currentApp;
  final String activityType;
  final String? workSessionId;
  final String? activeTabUrl;

  HeartbeatRequest({
    required this.currentApp,
    required this.activityType,
    this.workSessionId,
    this.activeTabUrl,
  });

  Map<String, dynamic> toJson() => _$HeartbeatRequestToJson(this);
}
```

---

## 3. API service

```dart
class AgentApi {
  AgentApi(this._client);
  final ApiClient _client;

  Future<AgentRegisterResponse> register(AgentRegisterRequest req) =>
      _client.post(
        '/agent/register',
        body: req.toJson(),
        parser: (json) =>
            AgentRegisterResponse.fromJson(json as Map<String, dynamic>),
      );

  Future<AgentConfig> config() => _client.get(
        '/agent/config',
        parser: (json) => AgentConfig.fromJson(json as Map<String, dynamic>),
      );

  Future<bool> sessionSync() => _client.post(
        '/agent/session/sync',
        body: {},
        parser: (json) => json['hasActiveSession'] as bool? ?? false,
      );

  Future<int> uploadBatch(ActivityBatchRequest req) => _client.post(
        '/agent/activity/batch',
        body: req.toJson(),
        parser: (json) => json['processedCount'] as int? ?? 0,
      );

  Future<void> heartbeat(HeartbeatRequest req) => _client.post(
        '/agent/activity/heartbeat',
        body: req.toJson(),
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### POST `/agent/register`

**Request:**

```json
{
  "hostname": "Pixel-7-Pro",
  "agentVersion": "1.0.0"
}
```

**Response:**

```json
{
  "success": true,
  "data": {
    "status": "registered",
    "workSessionId": "session-uuid"
  }
}
```

### GET `/agent/config`

**Response:**

```json
{
  "success": true,
  "data": {
    "trackingEnabled": true,
    "heartbeatIntervalSecs": 30,
    "batchFlushIntervalSecs": 120
  }
}
```

### POST `/agent/activity/heartbeat`

**Request:**

```json
{
  "currentApp": "com.acme.taskio",
  "activityType": "active",
  "workSessionId": "session-uuid"
}
```

**Response:**

```json
{
  "success": true,
  "data": { "ok": true, "workSessionId": "session-uuid" }
}
```

### POST `/agent/activity/batch`

**Request:**

```json
{
  "workSessionId": "session-uuid",
  "agentTimestamp": "2026-07-09T12:00:00.000Z",
  "records": [
    {
      "appName": "Taskio",
      "windowTitle": "My Tasks",
      "activityType": "active",
      "startedAt": "2026-07-09T11:58:00.000Z",
      "endedAt": "2026-07-09T12:00:00.000Z",
      "durationSecs": 120,
      "sequenceNumber": 1
    }
  ]
}
```

**Response:**

```json
{
  "success": true,
  "data": { "accepted": true, "processedCount": 1 }
}
```

### POST `/agent/session/sync`

**Response:**

```json
{
  "success": true,
  "data": {
    "hasActiveSession": true,
    "workSessionId": "session-uuid"
  }
}
```

---

## 5. Platform notes

| Platform | Collection approach |
|----------|---------------------|
| Android | UsageStatsManager (requires PACKAGE_USAGE_STATS permission) |
| iOS | Limited — track only in-app foreground time unless enterprise MDM |

**Privacy:** Show disclosure in onboarding; respect `trackingEnabled: false` from config.

---

## 6. No dedicated UI

Agent has no user-facing screens. Optional **Settings → Privacy** toggle that stops heartbeat when user disables tracking (local only; server policy may still require it for org).

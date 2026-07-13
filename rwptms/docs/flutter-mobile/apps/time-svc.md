# time-svc — Flutter Mobile Integration

Work sessions (check-in/out), breaks, attendance, leave requests, and task timers.

**Gateway prefix:** `/v1/time`  
**Entitlements:** `hr.attendance`, `hr.leave`, `hr.shifts`, `core.pm` (task timers)  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `TimeHomeScreen` | `/time` | `/summary/today`, `/session/validate` |
| `CheckInScreen` | modal | `POST /checkin`, `GET /checkin-requirements/me` |
| `TimelineScreen` | `/time/timeline` | `GET /timeline` |
| `LeaveRequestScreen` | `/time/leave` | `POST/GET /leave-requests` |
| `BreakButton` | FAB overlay | `POST /break/start`, `/break/end` |
| `TaskTimerChip` | persistent chip | `POST /task/:id/start` etc. |

### UI widgets

**TimeHomeScreen (hero card):**

```
┌─────────────────────────────────────┐
│  Today · Jul 9                      │
│  ┌─────────────────────────────────┐│
│  │     6h 24m active               ││
│  │     ████████░░  78% productive  ││
│  │  [  Check Out  ]  or [Check In] ││
│  └─────────────────────────────────┘│
│  Shift: 09:00–17:00  ✓ On time      │
│  [ Start break ▼ ]                  │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `SessionStatusCard` | Large CTA: Check In / Check Out / On Break |
| `ProductivityRing` | Circular chart from `productivityPct` |
| `TimelineItemTile` | Work/break/task segment with duration |
| `BreakTypePicker` | short_break, lunch_break, other |
| `LeaveRequestForm` | Date range picker + type dropdown |
| `AttendanceBadge` | present / late / absent / leave |

**Location:** Request GPS on check-in if `locationRequirement.enforceOnCheckin`.

---

## 2. Dart models

```dart
enum WorkSessionStatus { active, onBreak, completed }

enum AttendanceStatus { present, late, absent, leave, holiday, offDay }

enum BreakType { shortBreak, lunchBreak, other }

enum LeaveType { vacation, sick, personal, unpaid, other }

enum LeaveStatus { pending, approved, rejected }

@JsonSerializable()
class WorkSession {
  final String id;
  final String userId;
  final String date;
  final String? checkedInAt;
  final String? checkedOutAt;
  final String status;
  final int? activeSecs;
  final int? idleSecs;
  final int? totalSecs;
  final double? productivityPct;

  WorkSession({
    required this.id,
    required this.userId,
    required this.date,
    this.checkedInAt,
    this.checkedOutAt,
    required this.status,
    this.activeSecs,
    this.idleSecs,
    this.totalSecs,
    this.productivityPct,
  });

  bool get isActive =>
      status == 'active' || status == 'on_break';

  factory WorkSession.fromJson(Map<String, dynamic> json) =>
      _$WorkSessionFromJson(json);
}

@JsonSerializable()
class TodaySummary {
  final double totalHours;
  final double activeHours;
  final double idleHours;
  final double? productivityPct;
  final int sessionCount;
  final AttendanceStatus attendanceStatus;
  final bool isLate;
  final bool leftEarly;

  TodaySummary({
    required this.totalHours,
    required this.activeHours,
    required this.idleHours,
    this.productivityPct,
    required this.sessionCount,
    required this.attendanceStatus,
    this.isLate = false,
    this.leftEarly = false,
  });

  factory TodaySummary.fromJson(Map<String, dynamic> json) =>
      _$TodaySummaryFromJson(json);
}

@JsonSerializable()
class SessionValidation {
  final bool active;
  final String? sessionId;
  final String userId;

  SessionValidation({
    required this.active,
    this.sessionId,
    required this.userId,
  });

  factory SessionValidation.fromJson(Map<String, dynamic> json) =>
      _$SessionValidationFromJson(json);
}

@JsonSerializable()
class CheckinRequest {
  final String? timezone;
  final double? lat;
  final double? lng;
  final double? accuracyM;
  final String? deviceInfo;

  CheckinRequest({
    this.timezone,
    this.lat,
    this.lng,
    this.accuracyM,
    this.deviceInfo,
  });

  Map<String, dynamic> toJson() => _$CheckinRequestToJson(this);
}

@JsonSerializable()
class LeaveRequest {
  final String id;
  final String startDate;
  final String endDate;
  final String type;
  final String status;
  final String? reason;
  final double? dailyFraction;

  LeaveRequest({
    required this.id,
    required this.startDate,
    required this.endDate,
    required this.type,
    required this.status,
    this.reason,
    this.dailyFraction,
  });

  factory LeaveRequest.fromJson(Map<String, dynamic> json) =>
      _$LeaveRequestFromJson(json);
}
```

**JSON enum mapping:**

```dart
// breakType → "short_break" | "lunch_break" | "other"
// leave type → "vacation" | "sick" | ...
// attendanceStatus → "off_day" not offDay
```

---

## 3. API service

```dart
class TimeApi {
  TimeApi(this._client);
  final ApiClient _client;

  Future<SessionValidation> validateSession() => _client.get(
        '/time/session/validate',
        parser: (json) =>
            SessionValidation.fromJson(json as Map<String, dynamic>),
      );

  Future<TodaySummary> todaySummary({String timezone = 'UTC'}) =>
      _client.get(
        '/time/summary/today',
        query: {'timezone': timezone},
        parser: (json) => TodaySummary.fromJson(json as Map<String, dynamic>),
      );

  Future<WorkSession> checkIn(CheckinRequest req) => _client.post(
        '/time/checkin',
        body: req.toJson(),
        parser: (json) => WorkSession.fromJson(json as Map<String, dynamic>),
      );

  Future<WorkSession> checkOut(CheckinRequest req) => _client.post(
        '/time/checkout',
        body: req.toJson(),
        parser: (json) => WorkSession.fromJson(json as Map<String, dynamic>),
      );

  Future<WorkSession> startBreak(BreakType type) => _client.post(
        '/time/break/start',
        body: {'breakType': _breakTypeJson(type)},
        parser: (json) => WorkSession.fromJson(json as Map<String, dynamic>),
      );

  Future<WorkSession> endBreak() => _client.post(
        '/time/break/end',
        body: {},
        parser: (json) => WorkSession.fromJson(json as Map<String, dynamic>),
      );

  Future<void> startTaskTimer(String taskId, {String? notes}) =>
      _client.post(
        '/time/task/$taskId/start',
        body: if (notes != null) {'notes': notes} else {},
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### GET `/time/session/validate`

**Response:**

```json
{
  "success": true,
  "data": {
    "active": true,
    "sessionId": "session-uuid",
    "userId": "user-uuid",
    "orgId": "org-uuid"
  }
}
```

Use on app launch to set Check In vs Check Out button. See also [15-agent-flutter-session-startup.md](../../api/15-agent-flutter-session-startup.md).

### POST `/time/checkin`

**Request:**

```json
{
  "timezone": "Asia/Dubai",
  "lat": 25.2048,
  "lng": 55.2708,
  "accuracyM": 12.5,
  "deviceInfo": "flutter-mobile 1.0.0 android"
}
```

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "session-uuid",
    "userId": "user-uuid",
    "organizationId": "org-uuid",
    "date": "2026-07-09",
    "checkedInAt": "2026-07-09T06:00:00.000Z",
    "checkedOutAt": null,
    "status": "active",
    "activeSecs": 0,
    "productivityPct": null
  }
}
```

### POST `/time/checkout`

**Request:** Same optional body as check-in (location).

**Response:** Work session with `status: "completed"`, `checkedOutAt` set.

### GET `/time/summary/today?timezone=Asia/Dubai`

**Response:**

```json
{
  "success": true,
  "data": {
    "totalHours": 6.4,
    "activeHours": 5.1,
    "idleHours": 1.3,
    "totalSecs": 23040,
    "activeSecs": 18360,
    "idleSecs": 4680,
    "productivityPct": 79.7,
    "sessionCount": 1,
    "completedSessionCount": 0,
    "attendanceStatus": "present",
    "expectedShiftSecs": 28800,
    "isLate": false,
    "leftEarly": false,
    "shift": { "name": "Standard", "startTime": "09:00", "endTime": "17:00" }
  }
}
```

### POST `/time/break/start`

**Request:**

```json
{ "breakType": "lunch_break" }
```

### GET `/time/timeline?date=2026-07-09&timezone=Asia/Dubai`

**Response:**

```json
{
  "success": true,
  "data": {
    "workSession": { "id": "session-uuid", "status": "active" },
    "items": [
      {
        "type": "work_session",
        "start": "2026-07-09T06:00:00.000Z",
        "end": null,
        "data": {}
      },
      {
        "type": "break",
        "start": "2026-07-09T10:00:00.000Z",
        "end": "2026-07-09T10:30:00.000Z",
        "data": { "breakType": "lunch_break" }
      }
    ]
  }
}
```

### POST `/time/leave-requests` (entitlement: `hr.leave`)

**Request:**

```json
{
  "startDate": "2026-07-15",
  "endDate": "2026-07-17",
  "type": "vacation",
  "reason": "Family trip"
}
```

---

## 5. Error codes

| Code | When |
|------|------|
| `ACTIVE_SESSION_EXISTS` | Check-in while already active |
| `NOT_FOUND` | No active session for checkout |
| `FORBIDDEN` | Location policy violation |
| `VALIDATION_ERROR` | Outside shift hours |

---

## 6. Background behavior

- Poll `GET /time/session/validate` every 5 min when app is foreground
- Show persistent notification during active session (Android foreground service optional)
- Sync offline events via `POST /time/reconcile/offline` when connectivity returns

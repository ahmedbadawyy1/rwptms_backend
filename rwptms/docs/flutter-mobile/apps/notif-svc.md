# notif-svc — Flutter Mobile Integration

In-app notifications, unread badges, and user preferences.

**Gateway prefix:** `/v1/notifications`  
**Auth:** Bearer JWT (no entitlement gate on core routes)

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `NotificationCenterScreen` | `/notifications` | `GET /notifications` |
| `NotificationBell` | AppBar widget | `GET /notifications/unread-count` |
| `NotificationPrefsScreen` | `/settings/notifications` | preferences GET/PATCH |

### UI widgets

**NotificationCenterScreen:**

```
┌─────────────────────────────────────┐
│ Notifications          Mark all read│
├─────────────────────────────────────┤
│ ● Task assigned to you              │
│   RWPT-42 · 2h ago                  │
├─────────────────────────────────────┤
│ ○ Meeting reminder                  │
│   Standup · Tomorrow 9:00           │
├─────────────────────────────────────┤
│ ○ Chat message in #engineering      │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `NotificationBell` | Icon + badge count; tap opens center |
| `NotificationTile` | Icon by type, title, body, relative time |
| `UnreadDot` | Blue dot for `status: unread` |
| `NotificationTypeIcon` | Map type → icon/color |
| `PrefSwitchTile` | Toggle per notification category |

**Deep links:** Tap notification → navigate using `referenceType` + `referenceId`:

| referenceType | Navigate to |
|---------------|-------------|
| `task` | `/tasks/:referenceId` |
| `channel` | `/chat/:referenceId` |
| `meeting` | `/meetings/:referenceId` |
| `notion_page` | `/notion/:referenceId` |

---

## 2. Dart models

```dart
enum NotificationType {
  invitation,
  taskAssigned,
  taskComment,
  taskOverdue,
  chatMessage,
  meetingInvited,
  meetingReminder,
  dailySummary,
  systemAlert,
}

enum NotificationStatus { unread, read, dismissed }

@JsonSerializable()
class AppNotification {
  final String id;
  final String userId;
  final String organizationId;
  final String type;
  final String status;
  final String title;
  final String? body;
  final String? referenceType;
  final String? referenceId;
  final Map<String, dynamic>? data;
  final String createdAt;
  final String? readAt;

  AppNotification({
    required this.id,
    required this.userId,
    required this.organizationId,
    required this.type,
    required this.status,
    required this.title,
    this.body,
    this.referenceType,
    this.referenceId,
    this.data,
    required this.createdAt,
    this.readAt,
  });

  bool get isUnread => status == 'unread';

  factory AppNotification.fromJson(Map<String, dynamic> json) =>
      _$AppNotificationFromJson(json);
}

@JsonSerializable()
class NotificationPreferences {
  final bool emailEnabled;
  final bool inAppEnabled;
  final bool taskAssigned;
  final bool taskOverdue;
  final bool chatMessages;
  final bool dmMessages;
  final bool dailySummary;
  final bool meetingInvited;
  final bool reportReady;

  NotificationPreferences({
    this.emailEnabled = true,
    this.inAppEnabled = true,
    this.taskAssigned = true,
    this.taskOverdue = true,
    this.chatMessages = true,
    this.dmMessages = true,
    this.dailySummary = true,
    this.meetingInvited = true,
    this.reportReady = true,
  });

  factory NotificationPreferences.fromJson(Map<String, dynamic> json) =>
      _$NotificationPreferencesFromJson(json);
}
```

**JSON type values:** `task_assigned`, `chat_message`, `meeting_invited`, etc. (snake_case)

---

## 3. API service

```dart
class NotificationApi {
  NotificationApi(this._client);
  final ApiClient _client;

  Future<int> unreadCount() => _client.get(
        '/notifications/unread-count',
        parser: (json) => json as int,
      );

  Future<List<AppNotification>> list({
    int page = 1,
    int limit = 25,
    bool unreadOnly = false,
  }) =>
      _client.get(
        '/notifications',
        query: {
          'page': page,
          'limit': limit,
          if (unreadOnly) 'unreadOnly': 'true',
        },
        parser: (json) => (json as List)
            .map((e) => AppNotification.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<AppNotification?> markRead(String id) => _client.patch(
        '/notifications/$id/read',
        body: {},
        parser: (json) => json != null
            ? AppNotification.fromJson(json as Map<String, dynamic>)
            : null,
      );

  Future<void> markAllRead() => _client.post(
        '/notifications/mark-all-read',
        body: {},
        parser: (_) => null,
      );

  Future<NotificationPreferences> getPreferences() => _client.get(
        '/notifications/preferences',
        parser: (json) =>
            NotificationPreferences.fromJson(json as Map<String, dynamic>),
      );

  Future<NotificationPreferences> updatePreferences(
    Map<String, bool> updates,
  ) =>
      _client.patch(
        '/notifications/preferences',
        body: updates,
        parser: (json) =>
            NotificationPreferences.fromJson(json as Map<String, dynamic>),
      );
}
```

---

## 4. Endpoints — request / response

### GET `/notifications/unread-count`

**Response:**

```json
{ "success": true, "data": 5 }
```

Note: `data` is a **raw number**, not `{ count: 5 }`.

### GET `/notifications?page=1&limit=25&unreadOnly=true`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "notif-uuid",
      "userId": "user-uuid",
      "organizationId": "org-uuid",
      "type": "task_assigned",
      "status": "unread",
      "title": "Task assigned to you",
      "body": "RWPT-42: Fix login redirect",
      "referenceType": "task",
      "referenceId": "task-uuid",
      "data": { "projectId": "project-uuid", "key": "RWPT-42" },
      "createdAt": "2026-07-09T10:00:00.000Z",
      "readAt": null
    }
  ],
  "meta": { "page": 1, "limit": 25, "total": 5 }
}
```

### PATCH `/notifications/:id/read`

**Response:** Updated notification object or `null`.

### POST `/notifications/mark-all-read`

**Response:**

```json
{ "success": true, "data": { "ok": true } }
```

### GET `/notifications/preferences`

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "pref-uuid",
    "userId": "user-uuid",
    "emailEnabled": true,
    "inAppEnabled": true,
    "taskAssigned": true,
    "taskOverdue": true,
    "chatMessages": true,
    "dmMessages": true,
    "dailySummary": false,
    "reportReady": true,
    "updatedAt": "2026-07-01T00:00:00.000Z"
  }
}
```

### PATCH `/notifications/preferences`

**Request:**

```json
{
  "chatMessages": false,
  "dmMessages": true
}
```

---

## 5. Real-time

Socket.IO event on `user:{userId}` room:

```dart
socket.on('notification:new', (data) {
  final notif = AppNotification.fromJson(data as Map<String, dynamic>);
  ref.read(unreadCountProvider.notifier).increment();
  showInAppBanner(notif);
});
```

---

## 6. Push notifications (FCM/APNs)

The backend sends in-app notifications via WebSocket. For mobile push:

1. Register FCM token with your push bridge (if configured)
2. On tap → deep link using `referenceType` / `referenceId`
3. Sync read state: `PATCH /notifications/:id/read` when user opens

---

## 7. Notification type → UI mapping

| type | Icon | Color |
|------|------|-------|
| `task_assigned` | assignment_ind | blue |
| `task_overdue` | warning | orange |
| `chat_message` | chat | green |
| `meeting_invited` | videocam | purple |
| `meeting_reminder` | alarm | purple |
| `daily_summary` | summarize | grey |

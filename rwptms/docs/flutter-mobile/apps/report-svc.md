# report-svc — Flutter Mobile Integration

Employee dashboard, unified search, and personal activity views. Combines gateway routes from `dashboard`, `search`, and `activity` controllers.

**Gateway prefixes:** `/v1/dashboard`, `/v1/search`, `/v1/activity`  
**Entitlements:** `reports.productivity` (dashboard), `monitor.agent` (activity)  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `HomeDashboardScreen` | `/home` | `GET /dashboard/employee` |
| `GlobalSearchScreen` | `/search` | `GET /search` |
| `MyActivityScreen` | `/activity` | `GET /activity/me/today`, `/me/apps` |

### Home dashboard UI

```
┌─────────────────────────────────────┐
│ Good morning, Ahmed                 │
├─────────────────────────────────────┤
│ ┌──────────┐ ┌──────────┐           │
│ │ 5h 12m    │ │ 3 tasks  │           │
│ │ Active     │ │ Done     │           │
│ └──────────┘ └──────────┘           │
│ Weekly productivity                 │
│ ▁▃▅▇▅▃▁  (7-day sparkline)          │
│ [ Check In ]  or  [ Check Out ]     │
├─────────────────────────────────────┤
│ My tasks →                          │
│ Upcoming meetings →                 │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `StatCard` | Large number + label (active time, tasks done) |
| `ProductivitySparkline` | 7-point chart from `weeklyProductivity` |
| `QuickActionRow` | Check-in, start timer, new task |
| `SearchBar` | Opens `GlobalSearchScreen` |
| `ActivityHourChart` | Bar chart from `byHour` map |
| `AppUsageList` | Top apps by `totalSecs` |

---

## 2. Dart models

```dart
@JsonSerializable()
class EmployeeDashboard {
  final int activeSecondsToday;
  final int idleSecondsToday;
  final double productivityPercentToday;
  final int tasksDoneToday;
  final List<WeeklyProductivityPoint> weeklyProductivity;

  EmployeeDashboard({
    required this.activeSecondsToday,
    required this.idleSecondsToday,
    required this.productivityPercentToday,
    required this.tasksDoneToday,
    required this.weeklyProductivity,
  });

  factory EmployeeDashboard.fromJson(Map<String, dynamic> json) =>
      _$EmployeeDashboardFromJson(json);
}

@JsonSerializable()
class WeeklyProductivityPoint {
  final String date;
  final double productivity;

  WeeklyProductivityPoint({required this.date, required this.productivity});
  factory WeeklyProductivityPoint.fromJson(Map<String, dynamic> json) =>
      _$WeeklyProductivityPointFromJson(json);
}

@JsonSerializable()
class SearchResults {
  final List<dynamic> tasks;
  final List<dynamic> projects;
  final String source;

  SearchResults({
    required this.tasks,
    required this.projects,
    required this.source,
  });

  factory SearchResults.fromJson(Map<String, dynamic> json) => SearchResults(
        tasks: json['tasks'] as List? ?? [],
        projects: json['projects'] as List? ?? [],
        source: json['source'] as String? ?? 'fallback',
      );
}

@JsonSerializable()
class ActivityLogItem {
  final String id;
  final String userId;
  final String appName;
  final String? windowTitle;
  final String activityType;
  final String appCategory;
  final String startedAt;
  final String? endedAt;
  final int? durationSecs;

  ActivityLogItem({
    required this.id,
    required this.userId,
    required this.appName,
    this.windowTitle,
    required this.activityType,
    required this.appCategory,
    required this.startedAt,
    this.endedAt,
    this.durationSecs,
  });

  factory ActivityLogItem.fromJson(Map<String, dynamic> json) =>
      _$ActivityLogItemFromJson(json);
}

@JsonSerializable()
class AppUsageItem {
  final String appName;
  final int totalSecs;

  AppUsageItem({required this.appName, required this.totalSecs});
  factory AppUsageItem.fromJson(Map<String, dynamic> json) =>
      _$AppUsageItemFromJson(json);
}
```

---

## 3. API service

```dart
class DashboardApi {
  DashboardApi(this._client);
  final ApiClient _client;

  Future<EmployeeDashboard> employee({String timezone = 'UTC'}) =>
      _client.get(
        '/dashboard/employee',
        query: {'timezone': timezone},
        parser: (json) =>
            EmployeeDashboard.fromJson(json as Map<String, dynamic>),
      );

  Future<SearchResults> search(String q, {List<String> types = const ['task', 'project']}) =>
      _client.get(
        '/search',
        query: {'q': q, 'types': types.join(','), 'limit': 20},
        parser: (json) => SearchResults.fromJson(json as Map<String, dynamic>),
      );

  Future<Map<String, List<ActivityLogItem>>> activityToday({
    String timezone = 'UTC',
  }) =>
      _client.get(
        '/activity/me/today',
        query: {'timezone': timezone},
        parser: (json) {
          final byHour = json['byHour'] as Map<String, dynamic>;
          return byHour.map((hour, items) => MapEntry(
                hour,
                (items as List)
                    .map((e) =>
                        ActivityLogItem.fromJson(e as Map<String, dynamic>))
                    .toList(),
              ));
        },
      );

  Future<List<AppUsageItem>> appUsage({
    String? startDate,
    String? endDate,
    String timezone = 'UTC',
  }) =>
      _client.get(
        '/activity/me/apps',
        query: {
          if (startDate != null) 'startDate': startDate,
          if (endDate != null) 'endDate': endDate,
          'timezone': timezone,
        },
        parser: (json) => (json as List)
            .map((e) => AppUsageItem.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}
```

---

## 4. Endpoints — request / response

### GET `/dashboard/employee?timezone=Asia/Dubai`

**Response:**

```json
{
  "success": true,
  "data": {
    "activeSecondsToday": 18720,
    "idleSecondsToday": 3600,
    "productivityPercentToday": 83.9,
    "tasksDoneToday": 3,
    "weeklyProductivity": [
      { "date": "2026-07-03", "productivity": 72.5 },
      { "date": "2026-07-04", "productivity": 81.0 },
      { "date": "2026-07-05", "productivity": 0 },
      { "date": "2026-07-06", "productivity": 88.2 },
      { "date": "2026-07-07", "productivity": 76.4 },
      { "date": "2026-07-08", "productivity": 91.1 },
      { "date": "2026-07-09", "productivity": 83.9 }
    ]
  }
}
```

Aligns with `GET /time/summary/today` when same timezone is used.

### GET `/search?q=login&types=task,project&limit=20`

**Response:**

```json
{
  "success": true,
  "data": {
    "tasks": [
      {
        "id": "task-uuid",
        "key": "RWPT-42",
        "title": "Fix login redirect",
        "projectId": "project-uuid"
      }
    ],
    "projects": [
      { "id": "project-uuid", "name": "Mobile App", "key": "MOB" }
    ],
    "source": "meilisearch"
  }
}
```

### GET `/activity/me/today?timezone=Asia/Dubai`

**Response:**

```json
{
  "success": true,
  "data": {
    "byHour": {
      "2026-07-09T09:00:00.000+04:00": [
        {
          "id": "log-uuid",
          "userId": "user-uuid",
          "appName": "Taskio",
          "windowTitle": "My Tasks",
          "activityType": "active",
          "appCategory": "productive",
          "startedAt": "2026-07-09T05:00:00.000Z",
          "endedAt": "2026-07-09T05:30:00.000Z",
          "durationSecs": 1800
        }
      ]
    }
  }
}
```

### GET `/activity/me/apps?startDate=2026-07-09&endDate=2026-07-09`

**Response:**

```json
{
  "success": true,
  "data": [
    { "appName": "Taskio", "totalSecs": 7200 },
    { "appName": "VS Code", "totalSecs": 5400 }
  ]
}
```

---

## 5. Home screen composition

Combine data from multiple services:

```dart
Future<HomeState> loadHome() async {
  final dashboard = await dashboardApi.employee(timezone: userTimezone);
  final session = await timeApi.validateSession();
  final unread = await notificationApi.unreadCount();
  final tasks = await taskApi.list(assigneeId: currentUserId, limit: 5);
  return HomeState(
    dashboard: dashboard,
    isCheckedIn: session.active,
    unreadNotifications: unread,
    recentTasks: tasks,
  );
}
```

---

## 6. Search UX

- Debounce input 300ms
- Show grouped results: Projects section, Tasks section
- Tap task → `/tasks/:id`, tap project → `/projects/:id`
- Empty state with recent searches (local storage)

---

## 7. App category colors

| appCategory | Color |
|-------------|-------|
| `productive` | green |
| `unproductive` | red |
| `neutral` | grey |
| `uncategorized` | blue-grey |

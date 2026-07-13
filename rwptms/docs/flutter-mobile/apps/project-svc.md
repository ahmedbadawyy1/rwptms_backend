# project-svc — Flutter Mobile Integration

Projects, kanban boards, sprints, and project overview.

**Gateway prefix:** `/v1/projects`  
**Entitlement:** `core.pm` (sprints need `pm.scrum`)  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `ProjectListScreen` | `/projects` | `GET /projects` |
| `ProjectOverviewScreen` | `/projects/:id` | `GET /projects/:id/overview` |
| `KanbanBoardScreen` | `/projects/:id/board` | `GET /projects/:id/kanban` |
| `SprintPickerSheet` | bottom sheet | `GET /projects/:id/sprints` |

### UI widgets

**ProjectListScreen:**

```
┌─────────────────────────────────────┐
│ Projects                    🔍      │
├─────────────────────────────────────┤
│ ┌─────────────────────────────────┐ │
│ │ 🟦 Mobile App          72% ████░ │ │
│ │ 24 tasks · 3 overdue            │ │
│ └─────────────────────────────────┘ │
│ ┌─────────────────────────────────┐ │
│ │ 🟩 Backend API         45% ██░░ │ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

**KanbanBoardScreen** (horizontal scroll columns):

```
┌────────┬────────┬────────┬────────┐
│ To Do  │ Doing  │ Review │ Done   │
│ ┌────┐ │ ┌────┐ │        │ ┌────┐ │
│ │Card│ │ │Card│ │        │ │Card│ │
│ └────┘ │ └────┘ │        │ └────┘ │
│  + Add │        │        │        │
└────────┴────────┴────────┴────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `ProjectCard` | Name, color bar, progress ring, overdue badge |
| `KanbanColumn` | Column header + WIP count + task cards |
| `KanbanTaskCard` | Compact task card for drag target |
| `ProgressRing` | Circular progress from `progressPct` |
| `SprintBanner` | Active sprint name + dates |

Use `ReorderableListView` or drag package; on drop call `PATCH /tasks/:id/reorder`.

---

## 2. Dart models

```dart
@JsonSerializable()
class Project {
  final String id;
  final String name;
  final String key;
  final String? description;
  final String? startDate;
  final String? targetDate;
  final String color;
  final String status;
  final int? memberCount;
  final ProjectStats? progress;

  Project({
    required this.id,
    required this.name,
    required this.key,
    this.description,
    this.startDate,
    this.targetDate,
    required this.color,
    required this.status,
    this.memberCount,
    this.progress,
  });

  factory Project.fromJson(Map<String, dynamic> json) =>
      _$ProjectFromJson(json);
}

@JsonSerializable()
class ProjectStats {
  final int totalCount;
  final int doneCount;
  final int overdueCount;
  final double progressPct;
  final int todoCount;
  final int inProgressCount;
  final int reviewCount;

  ProjectStats({
    required this.totalCount,
    required this.doneCount,
    required this.overdueCount,
    required this.progressPct,
    required this.todoCount,
    required this.inProgressCount,
    required this.reviewCount,
  });

  factory ProjectStats.fromJson(Map<String, dynamic> json) =>
      _$ProjectStatsFromJson(json);
}

@JsonSerializable()
class KanbanColumn {
  final String id;
  final String name;
  final int position;
  final String? color;
  final bool isDoneCol;
  final List<KanbanTask> tasks;

  KanbanColumn({
    required this.id,
    required this.name,
    required this.position,
    this.color,
    this.isDoneCol = false,
    this.tasks = const [],
  });

  factory KanbanColumn.fromJson(Map<String, dynamic> json) =>
      _$KanbanColumnFromJson(json);
}

@JsonSerializable()
class KanbanTask {
  final String id;
  final String title;
  final String priority;
  final String? assignee;
  final String? dueDate;
  final String status;
  final bool isOverdue;
  final bool hasActiveTimer;

  KanbanTask({
    required this.id,
    required this.title,
    required this.priority,
    this.assignee,
    this.dueDate,
    required this.status,
    this.isOverdue = false,
    this.hasActiveTimer = false,
  });

  factory KanbanTask.fromJson(Map<String, dynamic> json) =>
      _$KanbanTaskFromJson(json);
}

@JsonSerializable()
class Sprint {
  final String id;
  final String projectId;
  final String name;
  final String? goal;
  final String status;
  final String? startDate;
  final String? endDate;
  final int? capacity;

  Sprint({
    required this.id,
    required this.projectId,
    required this.name,
    this.goal,
    required this.status,
    this.startDate,
    this.endDate,
    this.capacity,
  });

  factory Sprint.fromJson(Map<String, dynamic> json) => _$SprintFromJson(json);
}
```

---

## 3. API service

```dart
class ProjectApi {
  ProjectApi(this._client);
  final ApiClient _client;

  Future<List<Project>> list({int page = 1, String status = 'active'}) =>
      _client.get(
        '/projects',
        query: {'page': page, 'limit': 25, 'status': status},
        parser: (json) => (json as List)
            .map((e) => Project.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<Project> getById(String id) => _client.get(
        '/projects/$id',
        parser: (json) => Project.fromJson(json as Map<String, dynamic>),
      );

  Future<List<KanbanColumn>> kanban(String projectId) => _client.get(
        '/projects/$projectId/kanban',
        parser: (json) {
          final cols = (json['columns'] as List);
          return cols
              .map((e) => KanbanColumn.fromJson(e as Map<String, dynamic>))
              .toList();
        },
      );

  Future<List<Sprint>> sprints(String projectId) => _client.get(
        '/projects/$projectId/sprints',
        parser: (json) => (json as List)
            .map((e) => Sprint.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<void> reorderTask(
    String taskId, {
    required String columnId,
    required int position,
    String? expectedUpdatedAt,
  }) =>
      _client.patch(
        '/tasks/$taskId/reorder',
        body: {
          'columnId': columnId,
          'position': position,
          if (expectedUpdatedAt != null) 'expectedUpdatedAt': expectedUpdatedAt,
        },
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### GET `/projects?page=1&limit=25&status=active`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "project-uuid",
      "organizationId": "org-uuid",
      "name": "Mobile App",
      "key": "MOB",
      "description": "Flutter mobile client",
      "color": "#4F46E5",
      "status": "active",
      "startDate": "2026-01-01",
      "targetDate": "2026-12-31",
      "memberCount": 8,
      "progress": {
        "totalCount": 45,
        "doneCount": 32,
        "overdueCount": 3,
        "progressPct": 71.1,
        "todoCount": 5,
        "inProgressCount": 6,
        "reviewCount": 2,
        "cancelledCount": 0
      }
    }
  ],
  "meta": { "page": 1, "limit": 25, "total": 4, "totalPages": 1 }
}
```

### GET `/projects/:id/kanban`

**Response:**

```json
{
  "success": true,
  "data": {
    "columns": [
      {
        "id": "col-uuid",
        "name": "To Do",
        "position": 0,
        "color": "#94A3B8",
        "isDoneCol": false,
        "tasks": [
          {
            "id": "task-uuid",
            "title": "Login screen polish",
            "priority": "High",
            "assignee": "user-uuid",
            "dueDate": "2026-07-15",
            "status": "todo",
            "isOverdue": false,
            "hasActiveTimer": false
          }
        ]
      }
    ]
  }
}
```

### GET `/projects/:id/overview`

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "project-uuid",
    "name": "Mobile App",
    "summary": {
      "members": 8,
      "estimatedHours": 320,
      "progressPct": 71.1
    },
    "details": {
      "startDate": "2026-01-01",
      "targetDate": "2026-12-31",
      "status": "active"
    },
    "taskStatistics": {
      "total": 45,
      "done": 32,
      "overdue": 3,
      "managedTeams": 2
    },
    "stats": { "totalCount": 45, "doneCount": 32, "progressPct": 71.1 }
  }
}
```

### PATCH `/tasks/:id/reorder` (kanban drag)

**Request:**

```json
{
  "columnId": "col-uuid",
  "position": 2,
  "expectedUpdatedAt": "2026-07-09T12:00:00.000Z"
}
```

---

## 5. Real-time kanban

On `KanbanBoardScreen` mount:

```dart
socket.emit('project:join', {'projectId': projectId});
socket.on('issue:updated', (_) => ref.invalidate(kanbanProvider));
socket.on('issue:created', (_) => ref.invalidate(kanbanProvider));
```

On dispose: `project:leave`.

---

## 6. Sprint enums

```dart
enum SprintStatus { created, active, completed, cancelled }
```

Sprint complete strategy: `backlog` | `next_sprint` | `keep`

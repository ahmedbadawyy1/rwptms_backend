# task-svc — Flutter Mobile Integration

Tasks (issues), comments, worklogs, attachments, and personal task stats.

**Gateway prefix:** `/v1/tasks`  
**Entitlement:** `core.pm`  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `MyTasksScreen` | `/tasks` | `GET /tasks?assigneeId=me` |
| `TaskDetailScreen` | `/tasks/:id` | `GET /tasks/:id` |
| `CreateTaskSheet` | bottom sheet | `POST /tasks` |
| `TaskCommentsTab` | tab in detail | `POST /tasks/:id/comments` |
| `TaskWorklogSheet` | bottom sheet | `POST /tasks/:id/worklogs` |
| `TaskSearchScreen` | `/tasks/search` | `GET /tasks/search` |

### UI widgets

**TaskCard** (list item):

```
┌─────────────────────────────────────┐
│ RWPT-42  [High]          Due Jul 12 │
│ Fix login redirect bug              │
│ 👤 Ahmed    📁 Mobile App           │
└─────────────────────────────────────┘
```

**TaskDetailScreen:**

```
┌─────────────────────────────────────┐
│ ← RWPT-42                    ⋮      │
│ Fix login redirect bug              │
│ [In Progress ▼]  [High ▼]           │
├─────────────────────────────────────┤
│ Details │ Comments │ Activity       │
├─────────────────────────────────────┤
│ Description markdown...             │
│ Assignee: Ahmed Badawy              │
│ Due: Jul 12, 2026                   │
│ [ ▶ Start timer ]                   │
└─────────────────────────────────────┘
```

**Widgets to build:**

| Widget | Description |
|--------|-------------|
| `TaskCard` | Title, key, priority chip, due date, assignee avatar |
| `PriorityChip` | Color: critical=red, high=orange, medium=blue, low=grey |
| `StatusDropdown` | Calls `PATCH /tasks/:id/status` |
| `CommentBubble` | Author avatar, content, edited badge |
| `WorklogTile` | Duration formatted, date, comment |
| `AttachmentTile` | File name, size, download action |

---

## 2. Dart models

```dart
enum TaskPriority { critical, high, medium, low }

enum TaskStatus { todo, inProgress, review, done, cancelled, backlog }

@JsonSerializable()
class Task {
  final String id;
  final String projectId;
  final String key;
  final String title;
  final String? description;
  final String status;
  final String priority;
  final String? assigneeId;
  final String reporterId;
  final String? sprintId;
  final String? dueDate;
  final int? storyPoints;
  final List<String> labels;
  final String? columnId;
  final bool inBacklog;
  final bool isArchived;
  final String createdAt;
  final String updatedAt;
  final List<TaskComment>? comments;
  final List<TaskAttachment>? attachments;

  Task({
    required this.id,
    required this.projectId,
    required this.key,
    required this.title,
    this.description,
    required this.status,
    required this.priority,
    this.assigneeId,
    required this.reporterId,
    this.sprintId,
    this.dueDate,
    this.storyPoints,
    this.labels = const [],
    this.columnId,
    this.inBacklog = false,
    this.isArchived = false,
    required this.createdAt,
    required this.updatedAt,
    this.comments,
    this.attachments,
  });

  factory Task.fromJson(Map<String, dynamic> json) => _$TaskFromJson(json);
}

@JsonSerializable()
class TaskComment {
  final String id;
  final String issueId;
  final String userId;
  final String content;
  final bool isEdited;
  final String createdAt;
  final String updatedAt;

  TaskComment({
    required this.id,
    required this.issueId,
    required this.userId,
    required this.content,
    this.isEdited = false,
    required this.createdAt,
    required this.updatedAt,
  });

  factory TaskComment.fromJson(Map<String, dynamic> json) =>
      _$TaskCommentFromJson(json);
}

@JsonSerializable()
class CreateTaskRequest {
  final String projectId;
  final String title;
  final String? description;
  final String? assigneeId;
  final String? priority;
  final String? dueDate;
  final String? columnId;
  final List<String>? tags;

  CreateTaskRequest({
    required this.projectId,
    required this.title,
    this.description,
    this.assigneeId,
    this.priority,
    this.dueDate,
    this.columnId,
    this.tags,
  });

  Map<String, dynamic> toJson() => _$CreateTaskRequestToJson(this);
}

@JsonSerializable()
class ChangeStatusRequest {
  final String status;
  final String? comment;
  final String? transitionNote;

  ChangeStatusRequest({required this.status, this.comment, this.transitionNote});
  Map<String, dynamic> toJson() => _$ChangeStatusRequestToJson(this);
}

@JsonSerializable()
class TaskStats {
  final String startDate;
  final String endDate;
  final int tasksStarted;
  final int tasksCompleted;
  final int tasksOverdue;
  final double estimatedHours;
  final double actualHours;

  TaskStats({
    required this.startDate,
    required this.endDate,
    required this.tasksStarted,
    required this.tasksCompleted,
    required this.tasksOverdue,
    required this.estimatedHours,
    required this.actualHours,
  });

  factory TaskStats.fromJson(Map<String, dynamic> json) =>
      _$TaskStatsFromJson(json);
}
```

> **Note:** API returns priority as `Critical`/`High` (title case). Normalize in `fromJson`:

```dart
String normalizePriority(String p) => p.toLowerCase();
```

---

## 3. API service

```dart
class TaskApi {
  TaskApi(this._client);
  final ApiClient _client;

  Future<List<Task>> list({
    String? projectId,
    String? assigneeId,
    String? status,
    int page = 1,
    int limit = 25,
  }) =>
      _client.get(
        '/tasks',
        query: {
          if (projectId != null) 'projectId': projectId,
          if (assigneeId != null) 'assigneeId': assigneeId,
          if (status != null) 'status': status,
          'page': page,
          'limit': limit,
        },
        parser: (json) => (json as List)
            .map((e) => Task.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<Task> getById(String id) => _client.get(
        '/tasks/$id',
        parser: (json) => Task.fromJson(json as Map<String, dynamic>),
      );

  Future<Task> create(CreateTaskRequest req) => _client.post(
        '/tasks',
        body: req.toJson(),
        parser: (json) => Task.fromJson(json as Map<String, dynamic>),
      );

  Future<Task> updateStatus(String id, ChangeStatusRequest req) =>
      _client.patch(
        '/tasks/$id/status',
        body: req.toJson(),
        parser: (json) => Task.fromJson(json as Map<String, dynamic>),
      );

  Future<TaskComment> addComment(String taskId, String content) =>
      _client.post(
        '/tasks/$taskId/comments',
        body: {'content': content},
        parser: (json) => TaskComment.fromJson(json as Map<String, dynamic>),
      );

  Future<TaskStats> stats({
    required String startDate,
    required String endDate,
    String timezone = 'UTC',
  }) =>
      _client.get(
        '/tasks/stats',
        query: {
          'startDate': startDate,
          'endDate': endDate,
          'timezone': timezone,
        },
        parser: (json) => TaskStats.fromJson(json as Map<String, dynamic>),
      );
}
```

---

## 4. Endpoints — request / response

### GET `/tasks?assigneeId={userId}&page=1&limit=25`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "task-uuid",
      "projectId": "project-uuid",
      "key": "RWPT-42",
      "title": "Fix login redirect",
      "description": "Users redirected to wrong org",
      "status": "in_progress",
      "priority": "High",
      "assigneeId": "user-uuid",
      "reporterId": "user-uuid",
      "sprintId": null,
      "dueDate": "2026-07-15",
      "storyPoints": 3,
      "labels": ["bug", "mobile"],
      "columnId": "col-uuid",
      "inBacklog": false,
      "isArchived": false,
      "createdAt": "2026-07-01T00:00:00.000Z",
      "updatedAt": "2026-07-09T00:00:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 25,
    "total": 12,
    "totalPages": 1,
    "hasNext": false,
    "hasPrev": false
  }
}
```

### GET `/tasks/:id`

**Response:** Task object + nested arrays:

```json
{
  "success": true,
  "data": {
    "id": "task-uuid",
    "key": "RWPT-42",
    "title": "Fix login redirect",
    "comments": [
      {
        "id": "comment-uuid",
        "issueId": "task-uuid",
        "userId": "user-uuid",
        "content": "Reproduced on Android 14",
        "isEdited": false,
        "createdAt": "2026-07-09T10:00:00.000Z",
        "updatedAt": "2026-07-09T10:00:00.000Z"
      }
    ],
    "attachments": [],
    "history": [],
    "dependencies": []
  }
}
```

### POST `/tasks`

**Request:**

```json
{
  "projectId": "project-uuid",
  "title": "New mobile task",
  "description": "Details here",
  "assigneeId": "user-uuid",
  "priority": "medium",
  "dueDate": "2026-07-20",
  "tags": ["mobile"]
}
```

**Response:** Created `Task` object.

### PATCH `/tasks/:id/status`

**Request:**

```json
{
  "status": "done",
  "comment": "Fixed and deployed",
  "transitionNote": "QA approved"
}
```

### POST `/tasks/:id/comments`

**Request:**

```json
{ "content": "Looks good to me" }
```

### POST `/tasks/:id/worklogs`

**Request:**

```json
{
  "timeSpent": 3600,
  "comment": "Implementation",
  "loggedDate": "2026-07-09",
  "source": "manual"
}
```

`timeSpent` is in **seconds**.

### GET `/tasks/stats?startDate=2026-07-01&endDate=2026-07-09&timezone=Asia/Dubai`

**Response:**

```json
{
  "success": true,
  "data": {
    "startDate": "2026-07-01",
    "endDate": "2026-07-09",
    "timezone": "Asia/Dubai",
    "scope": "assigned_to",
    "userId": "user-uuid",
    "tasksStarted": 5,
    "tasksCompleted": 3,
    "tasksOverdue": 1,
    "estimatedHours": 16,
    "actualHours": 12.5,
    "efficiency": 0.78,
    "dataConfidence": 0.9,
    "confidenceReasons": []
  }
}
```

---

## 5. Real-time

Subscribe via Socket.IO after `project:join`:

| Event | Action |
|-------|--------|
| `issue:updated` | Refresh task in list/detail |
| `issue:created` | Prepend to board list |
| `task:assigned` | Show snackbar if assignee is current user |

See [ws-gateway.md](./ws-gateway.md).

---

## 6. Mobile UX tips

- Swipe actions on `TaskCard`: left = change status, right = open detail
- Pull-to-refresh on task lists
- Optimistic comment post with rollback on error
- Use `expectedUpdatedAt` from task for kanban reorder (project module)
